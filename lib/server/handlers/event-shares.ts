import {
  SHARE_METHODS,
  type AdminShareCounts,
  type AustralianTimeZone,
  type EventShareCounts,
  type EventStatus,
  type ShareMethod,
  type ShareMethodCount,
} from "@/lib/api/types";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { addDays, melbourneDateOf } from "../analytics-range";
import { requireAdmin } from "../auth";
import { rateLimitSecret, takeClientLimit, type KeyedLimit } from "../client-limits";
import { PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "../db";
import { HttpError, noContentPrivate, okPrivate, readJson } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { isLikelyBot, isOwnBeacon } from "./event-views";

/**
 * Share counts (docs/architecture.md, "Share counts"): how often each event is
 * shared, and how. Counts per event, method and Melbourne day
 * (public.event_share_counts), with nothing about who shared.
 */

/**
 * Shares counted per event per window; beyond it they're dropped. Keyed on the
 * event, not on anyone (private.take_event_rate_limit, bucket 'shares'): it
 * bounds how fast any number of clients together can inflate one event's
 * count, far above real sharing.
 */
export const SHARE_EVENT_RATE_LIMIT = { hits: 60, window: "1 minute" } as const;

/**
 * Shares counted from one client (its keyed IP address, ../client-limits.ts)
 * across all events per window; beyond it they're dropped, quietly. Generous
 * for a person (or a household, or a venue's Wi-Fi), small for one client
 * trying to inflate counts. The key is the keyed hash every per-client limit
 * uses, kept only for the window (purged within a day), and never beside a count.
 */
export const SHARE_CLIENT_RATE_LIMIT: KeyedLimit = { bucket: "event_shares", hits: 30, window: "10 minutes" };

/** `{"method":"…"}` is a few dozen bytes; anything much bigger isn't the app's beacon. */
export const MAX_SHARE_BODY_BYTES = 1024;

/** The most shared events the admin report lists. */
export const ADMIN_SHARE_EVENTS_LIMIT = 100;

/** Days in the admin report's recent window, today included. */
export const RECENT_SHARE_DAYS = 30;

const EVENT_NOT_FOUND = "Event not found.";

function isShareMethod(value: unknown): value is ShareMethod {
  return typeof value === "string" && (SHARE_METHODS as readonly string[]).includes(value);
}

/** Logged once per process while the database lacks the migration. */
let missingWarned = false;

/**
 * True when `err` is an undefined table or function error AND the catalogue
 * confirms 20270102000000_event_share_counts.sql isn't applied (as
 * hostPlansMissing, ../host-plan.ts): sharing works without it, uncounted.
 */
export async function shareCountsMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select to_regclass('public.event_share_counts') is null
           or to_regprocedure('private.record_share(uuid, text, integer, interval)') is null as missing`,
    );
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!missingWarned) {
    missingWarned = true;
    console.warn("Share counts: migration 20270102000000_event_share_counts.sql isn't applied; shares aren't counted until it is.");
  }
  return true;
}

/**
 * POST /api/events/[eventId]/shares — counts one share of a published event
 * (public, no account, no cookie). Body `{method}`, one of SHARE_METHODS.
 * Nothing about the person is stored; as for a view, the user agent is only
 * checked for bots, and only the app's own JSON beacon counts.
 *
 * 204 whether it was counted or not (a bot, not the app's beacon, a body over
 * 1 KB, over the per-client or the per-event limit, before the migration, a
 * database error); 400 `fieldErrors.method` for a method not on the list; 404
 * only for an event that isn't published. The share itself never waits on this.
 */
export const recordEventShare: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  if (isLikelyBot(req) || !isOwnBeacon(req)) return noContentPrivate();
  if (!isUuid(eventId)) throw new HttpError(404, EVENT_NOT_FOUND);

  let body: Record<string, unknown>;
  try {
    body = await readJson(req, MAX_SHARE_BODY_BYTES);
  } catch {
    // Too large: not the app's beacon. Ignored, quietly.
    return noContentPrivate();
  }
  const method = body.method;
  if (!isShareMethod(method)) {
    throw new HttpError(400, "Choose how the event was shared.", { method: `Must be one of: ${SHARE_METHODS.join(", ")}.` });
  }

  let result: string;
  try {
    const secret = rateLimitSecret(deps, "the share count's per-client limit was skipped");
    if (!(await takeClientLimit(req, deps, secret, SHARE_CLIENT_RATE_LIMIT, null))) return noContentPrivate();
    [{ result }] = await deps.db.query<{ result: string }>(`select private.record_share($1, $2, $3, $4::interval) as result`, [
      eventId,
      method,
      SHARE_EVENT_RATE_LIMIT.hits,
      SHARE_EVENT_RATE_LIMIT.window,
    ]);
  } catch (err) {
    if (await shareCountsMissing(deps.db, err)) return noContentPrivate();
    // A lost count isn't worth an error. Never log the request itself.
    console.error("Recording a share failed:", err instanceof Error ? err.message : "unknown error");
    return noContentPrivate();
  }
  if (result === "not_found") throw new HttpError(404, EVENT_NOT_FOUND);
  return noContentPrivate();
};

interface CountRow {
  method: string;
  last_30: number;
  all_time: number;
}

/** Every method in SHARE_METHODS order, zero-filled from `rows`. */
function byMethod(rows: readonly CountRow[]): ShareMethodCount[] {
  return SHARE_METHODS.map((method) => {
    const row = rows.find((r) => r.method === method);
    return { method, last30Days: row?.last_30 ?? 0, allTime: row?.all_time ?? 0 };
  });
}

const sum = (counts: readonly ShareMethodCount[], key: "last30Days" | "allTime") => counts.reduce((n, c) => n + c[key], 0);

/**
 * GET /api/admin/shares — admin. Share counts for every event together and
 * for the most shared ADMIN_SHARE_EVENTS_LIMIT events, each per method, over
 * the last RECENT_SHARE_DAYS Melbourne days (today included) and all time.
 * Counts only: there is nobody to name. Before the migration: 200 with
 * `available: false` and nothing counted. `private, no-store`.
 */
export const adminGetShareCounts: Handler = async (req, _params, deps) => {
  await requireAdmin(req, deps.verifyAccessToken);
  const recentFrom = addDays(melbourneDateOf(new Date()), -(RECENT_SHARE_DAYS - 1));
  const empty: AdminShareCounts = {
    available: false,
    recentFrom,
    countedSince: null,
    totals: { last30Days: 0, allTime: 0, byMethod: byMethod([]) },
    eventCount: 0,
    events: [],
  };

  let totals: (CountRow & { events: number; since: string | null })[];
  let top: { event_id: string; title: string; slug: string; status: EventStatus; starts_at: Date | string; time_zone: AustralianTimeZone | null }[];
  let perEvent: (CountRow & { event_id: string })[];
  try {
    // Every event together, per method; and how many events, and since when.
    totals = await deps.db.query(
      `select s.method,
              coalesce(sum(s.shares) filter (where s.day >= $1::date), 0)::int as last_30,
              sum(s.shares)::int as all_time,
              (select count(distinct t.event_id)::int from public.event_share_counts t) as events,
              (select min(t.day)::text from public.event_share_counts t) as since
         from public.event_share_counts s
        group by s.method`,
      [recentFrom],
    );
    // The most shared events, with what the list shows of each.
    top = await deps.db.query(
      `select e.id as event_id, e.title, e.slug, e.status::text as status, e.starts_at, e.time_zone
         from (select s.event_id, sum(s.shares) as all_time,
                      coalesce(sum(s.shares) filter (where s.day >= $1::date), 0) as last_30
                 from public.event_share_counts s
                group by s.event_id) t
         join public.events e on e.id = t.event_id
        order by t.all_time desc, t.last_30 desc, e.id
        limit $2`,
      [recentFrom, ADMIN_SHARE_EVENTS_LIMIT],
    );
    // Those events' counts per method, in one read.
    perEvent = top.length
      ? await deps.db.query(
          `select s.event_id, s.method,
                  coalesce(sum(s.shares) filter (where s.day >= $1::date), 0)::int as last_30,
                  sum(s.shares)::int as all_time
             from public.event_share_counts s
            where s.event_id = any($2::uuid[])
            group by s.event_id, s.method`,
          [recentFrom, top.map((t) => t.event_id)],
        )
      : [];
  } catch (err) {
    if (await shareCountsMissing(deps.db, err)) return okPrivate(empty);
    throw err;
  }

  const allMethods = byMethod(totals);
  const events: EventShareCounts[] = top.map((t) => {
    const methods = byMethod(perEvent.filter((r) => r.event_id === t.event_id));
    return {
      eventId: t.event_id,
      title: t.title,
      slug: t.slug,
      status: t.status,
      startsAt: new Date(t.starts_at).toISOString(),
      timeZone: t.time_zone ?? PLATFORM_TIME_ZONE,
      last30Days: sum(methods, "last30Days"),
      allTime: sum(methods, "allTime"),
      byMethod: methods,
    };
  });
  const report: AdminShareCounts = {
    available: true,
    recentFrom,
    countedSince: totals[0]?.since ?? null,
    totals: { last30Days: sum(allMethods, "last30Days"), allTime: sum(allMethods, "allTime"), byMethod: allMethods },
    eventCount: totals[0]?.events ?? 0,
    events,
  };
  return okPrivate(report);
};
