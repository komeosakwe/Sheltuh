import { SALES_TRACKS, type SalesMailStatus } from "@/lib/sales";
import { requireAdmin } from "../auth";
import { requireCronSecret } from "../cron-auth";
import type { Db } from "../db";
import type { Deps } from "../deps";
import { createdPrivate, HttpError, noContentPrivate, okPrivate, readJson } from "../http";
import { CRON_MONITORS, reportOpsNotice, withCronMonitor } from "../monitoring";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { SalesMailError, type SalesMail } from "../sales-mail";
import { ownDomain, runSalesMail, STALE_MAILBOX } from "../sales-sync";
import { fail } from "../validation";

/**
 * Linking a Gmail mailbox to the sales tracker (docs/architecture.md, "Sales
 * tracker: Gmail"). Admins only; read-only; off (503) until its settings
 * exist. Addresses and tokens are never logged.
 */
const redirectUri = (deps: Deps) => `${deps.siteUrl()}/admin/sales/connected`;

function salesMailOf(deps: Deps): SalesMail {
  const mail = deps.salesMail();
  if (!mail) throw new HttpError(503, "The Gmail link isn’t set up yet.");
  return mail;
}

/** What the page shows about email; undefined while the link is off. */
export async function salesMailStatus(deps: Pick<Deps, "salesMail" | "salesClaude"> & { db: Db }): Promise<SalesMailStatus | undefined> {
  if (!deps.salesMail()) return undefined;
  const [mailboxes, found] = await Promise.all([
    deps.db.query<{ id: string; email: string; problem: "reconnect" | "failed" | null; checked_at: Date | null; stale: boolean }>(
      `select id, email, problem, checked_at, ${STALE_MAILBOX} as stale from private.sales_mailboxes order by email`,
    ),
    deps.db.query<SalesMailStatus["found"][number]>(
      `select f.address_hash as id, f.email, f.name, f.org, f.track, f.summary from private.sales_found f
        where f.state = 'offered' and not exists (select 1 from private.sales_people p where p.email = f.email)
        order by f.created_at desc, f.address_hash limit 100`,
    ),
  ]);
  return {
    sorting: deps.salesClaude() !== undefined,
    mailboxes: mailboxes.map((box) => ({
      id: box.id,
      email: box.email,
      problem: box.problem,
      checkedAt: box.checked_at && new Date(box.checked_at).toISOString(),
      stale: box.stale,
    })),
    found,
  };
}

/** POST /api/admin/sales/mailboxes/start — Google's page to allow reading: {url}. */
export const adminStartSalesMailbox: Handler = async (req, _params, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  return okPrivate({ url: salesMailOf(deps).authUrl(admin.userId, redirectUri(deps)) });
};

/**
 * POST /api/admin/sales/mailboxes {code, state} — back from Google. Only the
 * admin who started it, within 10 minutes, and only a mailbox at our own
 * domain that isn't the site's own: tickets and support aren't sales.
 * Linking one that's already there replaces its token.
 */
export const adminConnectSalesMailbox: Handler = async (req, _params, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const mail = salesMailOf(deps);
  const { code, state } = await readJson(req);
  if (typeof code !== "string" || !code || code.length > 2000 || typeof state !== "string" || state.length > 500) {
    throw new HttpError(400, "That link has expired. Connect Gmail again.");
  }
  let linked: { email: string; token: string } | null;
  try {
    linked = await mail.connect(admin.userId, code, state, redirectUri(deps));
  } catch (err) {
    if (!(err instanceof SalesMailError)) throw err;
    if (err.reason === "not_granted") throw new HttpError(400, "Google didn’t give permission to read the mailbox. Connect it again and tick the box.");
    if (err.revoked) throw new HttpError(400, "That link has expired. Connect Gmail again.");
    console.error("Sales mailbox not linked:", err.reason);
    throw new HttpError(502, "Couldn’t reach Google. Try again.");
  }
  if (!linked) throw new HttpError(400, "That link has expired. Connect Gmail again.");
  const domain = ownDomain(deps.siteUrl());
  if (!linked.email.endsWith(`@${domain}`)) {
    await mail.revoke(linked.email, linked.token);
    throw new HttpError(400, `Choose a mailbox that ends in @${domain}.`);
  }
  if (deps.siteAddresses().includes(linked.email)) {
    await mail.revoke(linked.email, linked.token);
    throw new HttpError(400, "That mailbox is for tickets and support, so we don’t read it. Choose another.");
  }
  await deps.db.query(
    `insert into private.sales_mailboxes (email, refresh_token_encrypted, connected_by) values ($1, $2, $3)
     on conflict (email) do update set refresh_token_encrypted = excluded.refresh_token_encrypted,
       connected_by = excluded.connected_by, connected_at = now(), leased_until = null, problem = null`,
    [linked.email, linked.token, admin.userId],
  );
  deps.defer(async () => {
    await runSalesMail(deps);
  });
  return createdPrivate({ email: linked.email });
};

/**
 * DELETE /api/admin/sales/mailboxes/[mailboxId] — stops reading it and takes
 * back Google's permission: {revoked}, false when Google couldn't be told and
 * the admin has to. What was logged stays; people found in it who haven't been
 * added go.
 */
export const adminDisconnectSalesMailbox: Handler<{ mailboxId: string }> = async (req, { mailboxId }, deps) => {
  await requireAdmin(req, deps.verifyAccessToken);
  const [box] = isUuid(mailboxId)
    ? await deps.db.query<{ email: string; token: string }>(
        `with offers as (delete from private.sales_found where mailbox_id = $1 and state = 'offered')
         delete from private.sales_mailboxes where id = $1 returning email, refresh_token_encrypted as token`,
        [mailboxId],
      )
    : [];
  if (!box) return okPrivate({ revoked: true });
  const revoked = (await deps.salesMail()?.revoke(box.email, box.token)) ?? false;
  if (!revoked) console.error("Sales mailbox unlinked, but Google couldn’t be told.");
  return okPrivate({ revoked });
};

/** POST /api/admin/sales/found/[foundId] {track} adds them to the tracker; {track: null} says they aren't sales. Either way they aren't offered again. Someone added has their emails read after the response. */
export const adminAnswerSalesFound: Handler<{ foundId: string }> = async (req, { foundId }, deps) => {
  const { db, verifyAccessToken } = deps;
  const admin = await requireAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const track = body.track === null ? null : SALES_TRACKS.find((value) => value === body.track);
  if (track === undefined) fail({ track: "Choose hosts, sponsors or funding." });
  if (!/^[0-9a-f]{64}$/.test(foundId)) throw new HttpError(404, "That one’s already done.");
  const [row] = await db.query<{ done: number }>(
    `with f as (
       select * from private.sales_found where address_hash = $1 and state = 'offered' for update
     ), added as (
       insert into private.sales_people (name, org, email, track, email_source, created_by)
       select f.name, f.org, f.email, $2, 'We were already emailing them', $3 from f where $2::text is not null
       on conflict (email) where email <> '' do nothing
     ), closed as (
       update private.sales_found s set state = 'done', email = '', name = '', org = '', track = null, summary = '', mailbox_id = null from f where s.address_hash = f.address_hash
       returning 1
     )
     select count(*)::int as done from closed`,
    [foundId, track, admin.userId],
  );
  if (!row?.done) throw new HttpError(404, "That one’s already done.");
  if (track) {
    deps.defer(async () => {
      await runSalesMail(deps);
    });
  }
  return noContentPrivate();
};

/**
 * Reports a mailbox with no good check for over an hour, about once an hour
 * while it lasts: how far into its hour it is picks one run of the six.
 */
async function reportStaleMailboxes(deps: Deps): Promise<void> {
  if (!deps.salesMail()) return;
  const [row] = await deps.db.query<{ due: boolean }>(
    `select exists (select 1 from private.sales_mailboxes
                     where ${STALE_MAILBOX} and extract(epoch from now() - coalesce(checked_at, connected_at))::bigint % 3600 < 600) as due`,
  );
  if (row?.due) await reportOpsNotice("sales-mailbox-stale", "A sales mailbox hasn't been fully read for over an hour", deps.defer);
}

/** GET /api/cron/sales-mail — Vercel Cron, every 10 minutes. Counts only; does nothing while the link is off. */
export const runSalesMailCron: Handler = async (req, _params, deps) => {
  requireCronSecret(req, deps.cronSecret());
  return withCronMonitor(CRON_MONITORS.salesMail, deps, async () => {
    const run = await runSalesMail(deps);
    await reportStaleMailboxes(deps);
    return okPrivate(run);
  });
};
