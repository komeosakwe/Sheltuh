import postgres from "postgres";
import { HttpError } from "./http";
import { withArrayTypes } from "./postgres-arrays";

/**
 * The only database surface handlers use: parameterised SQL in, plain rows
 * out. Production runs it over postgres.js against Supabase's Postgres
 * (DATABASE_URL); tests run the same SQL against an in-process PGlite
 * (tests/server/test-db.ts), so the queries and the migration's functions
 * are exercised for real rather than mocked.
 */
/**
 * JSON params are passed as JSON.stringify'd strings and cast in SQL with
 * `$n::text::jsonb`: the explicit text type stops either driver from
 * re-encoding the string as a JSON string literal.
 */
export interface Db {
  /** One statement a call. Never a bare `begin`, which nothing here stops: the next call may use another connection. */
  query<T = Record<string, unknown>>(text: string, params?: unknown[], options?: QueryOptions): Promise<T[]>;
}

/** Per-query options. A driver that can't cancel (the tests' PGlite) ignores them. */
export interface QueryOptions {
  /**
   * Cancels the query when aborted: a query still waiting for a connection
   * never starts, a running one is cancelled on the server (as after
   * QUERY_TIMEOUT_MS). Either way the promise rejects.
   */
  signal?: AbortSignal;
}

/** Hosts reached without leaving the machine: no TLS needed (local test clusters, the dev database). */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** What postgres.js resolved a URL (plus PGHOST, PGSSL, …) to: where it will connect, and its TLS setting. */
export interface ResolvedConnection {
  host: string[];
  path: string | false;
  ssl: unknown;
}

/** TLS settings that encrypt and can't be talked down to plain text by the network. */
export type DatabaseTls = "require" | { ca: string; rejectUnauthorized: true };

/**
 * TLS settings postgres.js may connect without: off (false, an empty value,
 * "disable"/"false" from PGSSL, which postgres.js only maps to off when they
 * come from the URL), "prefer" (falls back to plain text if the server, or
 * someone in the middle, declines TLS) and "allow".
 */
function isWeakTls(ssl: unknown): boolean {
  return !ssl || ssl === "disable" || ssl === "false" || ssl === "prefer" || ssl === "allow";
}

/**
 * The CA certificate from DATABASE_CA_CERT (PEM), if set: optional hardening
 * that turns TLS into full verification (the certificate must chain to this
 * CA and name the host), which stops an attacker in the middle as well as an
 * eavesdropper. A value pasted with literal "\n" sequences is accepted.
 * Throws, naming only the variable, when it's set but isn't a PEM certificate.
 */
export function databaseCaCert(env: Record<string, string | undefined> = process.env): string | undefined {
  const raw = env.DATABASE_CA_CERT?.trim();
  if (!raw) return undefined;
  const pem = raw.replace(/\\n/g, "\n");
  if (!pem.includes("-----BEGIN CERTIFICATE-----") || !pem.includes("-----END CERTIFICATE-----")) {
    throw new Error("DATABASE_CA_CERT is set but isn't a PEM certificate (-----BEGIN CERTIFICATE----- …)");
  }
  return pem;
}

/**
 * The TLS setting to force on a connection, or undefined to leave
 * postgres.js's own setting alone. Decided from what postgres.js itself
 * parsed (`postgres(url).options`), so the URL is never read two different
 * ways: several hosts, a password holding "@" or "," and the PGHOST and
 * PGSSL fallbacks all count exactly as postgres.js will use them.
 *
 * - Every host on this machine (localhost, 127.0.0.1, ::1) or a unix socket:
 *   left alone. Local test clusters and the dev database don't do TLS.
 * - Any other host: TLS is always required, whatever the URL says. A setting
 *   that allows plain text (none, disable, false, an empty value, allow,
 *   prefer) is overridden to "require", so a pasted `sslmode=disable` can't
 *   send buyers' personal data and the database password in the clear. A
 *   stronger setting already in force (require, verify-full, from the URL or
 *   PGSSL) is kept.
 * - With a CA certificate (DATABASE_CA_CERT), any other host gets full
 *   verification against that CA instead, whatever else was set.
 *
 * "require" encrypts without checking the server's certificate (as libpq's
 * sslmode=require): it beats eavesdropping, not an active attacker in the
 * middle. The CA certificate closes that gap.
 */
export function forcedDatabaseTls(resolved: ResolvedConnection, caCert?: string): DatabaseTls | undefined {
  const local =
    Boolean(resolved.path) ||
    (resolved.host.length > 0 && resolved.host.every((host) => LOCAL_HOSTS.has(host.toLowerCase())));
  if (local) return undefined;
  if (caCert) return { ca: caCert, rejectUnauthorized: true };
  return isWeakTls(resolved.ssl) ? "require" : undefined;
}

type ConnectOptions = Omit<postgres.Options<Record<string, postgres.PostgresType>>, "ssl" | "host" | "path">;

/**
 * A postgres.js client with forcedDatabaseTls applied. Everything that
 * connects with DATABASE_URL goes through here (the app, the dev seed
 * script). Creating a postgres.js client doesn't connect (connections open
 * on the first query), so the first client is only used to read how
 * postgres.js resolved the URL, and is kept when nothing needs forcing.
 */
export function connectPostgres(
  databaseUrl: string,
  options: ConnectOptions,
  env: Record<string, string | undefined> = process.env,
): postgres.Sql {
  const sql = postgres(databaseUrl, options);
  const { host, path, ssl: parsedSsl } = sql.options;
  const ssl = forcedDatabaseTls({ host, path: path || false, ssl: parsedSsl }, databaseCaCert(env));
  return ssl === undefined ? sql : postgres(databaseUrl, { ...options, ssl });
}

/** Connections per server instance; also the most queries in flight at once (see createPostgresDb). */
export const POOL_MAX = 5;
/** A query still running after this is cancelled, so a request fails fast instead of hanging to the platform's limit. */
export const QUERY_TIMEOUT_MS = 20_000;
/** How long a cancelled query has to stop before its connection is closed on it, so its request ends even if the cancel never arrived. */
export const CANCEL_GRACE_SECONDS = 5;

/**
 * The longest a query waits for a free connection before it is turned away
 * (503, DATABASE_BUSY_MESSAGE): half of QUERY_TIMEOUT_MS, so a request behind
 * a slow spell is answered while its caller is still there, instead of
 * queueing without end.
 */
export const QUEUE_MAX_WAIT_MS = 10_000;

/** What a caller is told when its query was turned away after QUEUE_MAX_WAIT_MS. */
export const DATABASE_BUSY_MESSAGE = "Sheltüh is busy. Try again in a moment.";

/** At most one "turned away" log line in this long: under load every waiter would write the same one. */
const BUSY_LOG_INTERVAL_MS = 60_000;

/**
 * At most `max` of the given tasks run at once; the rest wait their turn, in order.
 * Also how one report keeps from taking every connection (handlers/insights.ts).
 *
 * With `maxWaitMs`, a task that has waited that long for its turn is given
 * up on: it leaves the line, never runs, and its promise rejects with a 503
 * (DATABASE_BUSY_MESSAGE; `onTurnedAway`, if given, is called first). Without
 * it a task waits as long as it takes.
 */
export function concurrencyLimit(max: number, options: { maxWaitMs?: number; onTurnedAway?: () => void } = {}) {
  const { maxWaitMs, onTurnedAway } = options;
  let active = 0;
  const waiting: (() => void)[] = [];
  /** Resolves when a finishing task hands this one its slot; rejects, out of the line, after `maxWaitMs`. */
  const turn = () =>
    new Promise<void>((resolve, reject) => {
      const giveUp = () => {
        const place = waiting.indexOf(start);
        // Already handed its slot: it runs.
        if (place === -1) return;
        waiting.splice(place, 1);
        onTurnedAway?.();
        reject(new HttpError(503, DATABASE_BUSY_MESSAGE));
      };
      const timer = maxWaitMs === undefined ? undefined : setTimeout(giveUp, maxWaitMs);
      const start = () => {
        clearTimeout(timer);
        resolve();
      };
      waiting.push(start);
    });
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    // A finishing task hands its slot straight to the next in line, so nothing that arrives in between can take it too.
    // One that gave up waiting never held a slot: its rejection leaves here, before the `finally` that passes one on.
    if (active >= max) await turn();
    else active += 1;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active -= 1;
    }
  };
}

type SqlQuery = ReturnType<postgres.Sql["unsafe"]>;

/**
 * Asks the server to cancel `query`, over a connection of its own (as
 * Postgres requires). Best effort, and never throws: a request that can't be
 * sent is logged by its code. postgres.js's own `cancel()` drops the promise
 * that says so, an unhandled rejection, so this calls the function behind it
 * (and falls back to `cancel()` should a later version not have it).
 */
function requestCancel(query: SqlQuery) {
  const internals = query as unknown as { canceller?: ((query: SqlQuery) => unknown) | null };
  // The constructor turns a throw into a rejection too.
  new Promise((resolve) => {
    const send = internals.canceller;
    if (typeof send !== "function") return resolve(query.cancel());
    internals.canceller = null;
    resolve(send(query));
  }).catch((err: unknown) => {
    // The code only: the message can name the host.
    console.warn(`Database: a cancel request couldn't be sent (${pgErrorCode(err) ?? "unknown error"}).`);
  });
}

/**
 * The app's pool: POOL_MAX postgres.js clients of one connection each, not
 * one client of POOL_MAX connections, so that a single connection can be
 * retired.
 *
 * A cancel request names a connection, not a query, and travels separately:
 * it can arrive once its query has finished, and would then cancel whatever
 * that connection runs next, someone else's request. So a connection that a
 * cancel was ever sent for runs nothing more: it's closed as soon as its
 * query settles (or after CANCEL_GRACE_SECONDS), and only then does its slot
 * go to a new one, so a slow spell neither shrinks the pool nor piles up
 * connections.
 *
 * Behind the transaction pooler this nearly closes the gap: the pooler looks
 * the query up by our connection, so a cancel for one that is idle or gone
 * goes nowhere. What's left is the pooler's own: a cancel it is passing on
 * just as it gives the server connection to someone else.
 */
export function createPostgresDb(databaseUrl: string): Db {
  const connect = () =>
    withArrayTypes(connectPostgres(databaseUrl, {
      // Supabase's transaction-mode pooler (port 6543), which serverless
      // hosting should use, doesn't support prepared statements.
      prepare: false,
      max: 1,
      // postgres.js's own first query on a connection, for the array types: if the connection goes while it's
      // unanswered, its rejection is caught by nobody and ends the process. They're registered here instead.
      fetch_types: false,
      idle_timeout: 20,
      // Fail fast (seconds) when the database can't be reached, e.g. a paused
      // project, instead of holding the request open for postgres.js's 30s default.
      connect_timeout: 10,
    }));
  // Clients not running anything, the last used on top, so the rest can time out. The first is made now
  // (it doesn't connect yet), so a DATABASE_URL or certificate that can't be used fails here.
  const idle = [connect()];
  // Never more queries in flight than connections: past that postgres.js used to pipeline further
  // queries onto busy connections, and through Supabase's transaction pooler a pipelined
  // query can stall until the platform kills the request (organiser analytics, which runs
  // a dozen queries at once, hung for 300s in production, 31 Oct 2026, with the database idle).
  // A query that has waited QUEUE_MAX_WAIT_MS for one of them is turned away (503) rather than left in a line with
  // no end: its request would otherwise wait until the platform ends it, holding a place others are behind.
  let lastBusyLog = 0;
  const limit = concurrencyLimit(POOL_MAX, {
    maxWaitMs: QUEUE_MAX_WAIT_MS,
    onTurnedAway() {
      const now = Date.now();
      if (now - lastBusyLog < BUSY_LOG_INTERVAL_MS) return;
      lastBusyLog = now;
      console.warn(`Database: a query waited ${QUEUE_MAX_WAIT_MS} ms for a connection and was turned away.`);
    },
  });
  return {
    query<T>(text: string, params: unknown[] = [], options: QueryOptions = {}) {
      const { signal } = options;
      return limit(async () => {
        signal?.throwIfAborted();
        const sql = idle.pop() ?? connect();
        const pending = sql.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
        let retired = false;
        let grace: ReturnType<typeof setTimeout> | undefined;
        const close = () => void sql.end({ timeout: 0 }).catch(() => {});
        const cancel = () => {
          if (retired) return;
          retired = true;
          // The backstop, set first: a query that hasn't stopped by then is closed on, and rejects.
          grace = setTimeout(close, CANCEL_GRACE_SECONDS * 1000);
          requestCancel(pending);
        };
        const timer = setTimeout(cancel, QUERY_TIMEOUT_MS);
        signal?.addEventListener("abort", cancel, { once: true });
        try {
          const rows = await pending;
          return rows as unknown as T[];
        } finally {
          clearTimeout(timer);
          signal?.removeEventListener("abort", cancel);
          clearTimeout(grace);
          // Closed now, not after the grace: it may be half open still, beside its replacement. (One still
          // connecting, TCP or TLS, is out of reach: postgres.js gives it up to connect_timeout, 10 s, to connect,
          // and one that does then stays, unused, for up to idle_timeout, 20 s.)
          if (retired) close();
          else idle.push(sql);
        }
      });
    },
  };
}

/** SQLSTATE of a database error from either driver, if it is one. */
export function pgErrorCode(err: unknown): string | undefined {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}

/** Constraint name of a database error (postgres.js and PGlite name the field differently). */
export function pgConstraint(err: unknown): string | undefined {
  const e = err as { constraint_name?: unknown; constraint?: unknown } | null;
  const name = e?.constraint_name ?? e?.constraint;
  return typeof name === "string" ? name : undefined;
}

export const PG_UNIQUE_VIOLATION = "23505";
export const PG_FOREIGN_KEY_VIOLATION = "23503";
/** An ON DELETE RESTRICT foreign key's code from PostgreSQL 18 (23503 before). */
export const PG_RESTRICT_VIOLATION = "23001";
export const PG_CHECK_VIOLATION = "23514";
export const PG_UNDEFINED_FUNCTION = "42883";
export const PG_UNDEFINED_COLUMN = "42703";
export const PG_UNDEFINED_TABLE = "42P01";
