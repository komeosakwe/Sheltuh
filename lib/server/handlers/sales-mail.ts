import { SALES_TRACKS, type SalesMailStatus } from "@/lib/sales";
import { requireSalesOrAdmin, type Caller } from "../auth";
import { requireCronSecret } from "../cron-auth";
import type { Db } from "../db";
import type { Deps } from "../deps";
import { createdPrivate, HttpError, noContentPrivate, okPrivate, readJson } from "../http";
import { CRON_MONITORS, reportOpsNotice, withCronMonitor } from "../monitoring";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { salesEmailsReady } from "../sales-emails";
import { withSalesPipeline } from "../sales-pipeline";
import { SalesMailError, type SalesMail } from "../sales-mail";
import { ownDomain, runSalesMail, SORTING_DOWN, STALE_MAILBOX, type SalesMailRun } from "../sales-sync";
import { salesPrivacyMissing, STOPPED, stoppedField } from "../sales-privacy";
import { fail } from "../validation";

/**
 * Linking a Gmail mailbox to the sales tracker (docs/architecture.md, "Sales
 * tracker: Gmail"). Admins and the sales role; read-only; off (503) until
 * its settings exist. Addresses and tokens are never logged.
 */
const redirectUri = (deps: Deps) => `${deps.siteUrl()}/admin/sales/connected`;

function salesMailOf(deps: Deps): SalesMail {
  const mail = deps.salesMail();
  if (!mail) throw new HttpError(503, "The Gmail link isn’t set up yet.");
  return mail;
}

/**
 * Whose offers from "found in Gmail" a caller sees and answers: an admin, all
 * of them (null); someone with only the sales role, those found in a mailbox
 * they linked. An offer sums up a sent email, so another's mailbox's stay with
 * its linker and the admins.
 */
const offersOnlyFrom = (caller: Caller): string | null => (caller.isAdmin ? null : caller.userId);
/** SQL: offer `f` is one that parameter `n` (offersOnlyFrom) may see. */
const offerFor = (n: number) =>
  `($${n}::uuid is null or f.mailbox_id in (select b.id from private.sales_mailboxes b where b.connected_by = $${n}::uuid))`;

/** What the page shows about email, to this caller; undefined while the link is off, or its migration isn't applied. */
export async function salesMailStatus(deps: Pick<Deps, "salesMail" | "salesClaude"> & { db: Db }, caller: Caller): Promise<SalesMailStatus | undefined> {
  if (!deps.salesMail()) return undefined;
  try {
    return await readStatus(deps, offersOnlyFrom(caller));
  } catch (err) {
    if (await salesPrivacyMissing(deps.db, err)) return undefined;
    throw err;
  }
}

async function readStatus(deps: Pick<Deps, "salesClaude"> & { db: Db }, onlyFrom: string | null): Promise<SalesMailStatus> {
  // Nor anyone at someone's other address (20261231000060_sales_named_emails.sql).
  const others = (await salesEmailsReady(deps.db))
    ? "and not exists (select 1 from private.sales_person_emails e where private.email_key(e.email) = private.email_key(f.email))"
    : "";
  const [mailboxes, found] = await Promise.all([
    deps.db.query<{
      id: string;
      email: string;
      problem: "reconnect" | "failed" | null;
      checked_at: Date | null;
      stale: boolean;
      sorting_down: Date | null;
      connected_by: string | null;
    }>(
      `select id, email, problem, checked_at, ${STALE_MAILBOX} as stale, case when ${SORTING_DOWN} then sorting_failed_since end as sorting_down, connected_by
         from private.sales_mailboxes order by email`,
    ),
    // An admin sees every mailbox's offers, so is told which each came from (a sales account's, say) before adding it.
    deps.db.query<SalesMailStatus["found"][number]>(
      `select f.address_hash as id, f.email, f.name, f.org, f.track, f.summary
              ${onlyFrom === null ? `, (select b.email from private.sales_mailboxes b where b.id = f.mailbox_id) as "foundIn"` : ""}
         from private.sales_found f
        where f.state = 'offered' and not exists (select 1 from private.sales_people p where p.email <> '' and private.email_key(p.email) = private.email_key(f.email))
          ${others} and ${offerFor(1)}
        order by f.created_at desc, f.address_hash limit 100`,
      [onlyFrom],
    ),
  ]);
  const sorting = deps.salesClaude() !== undefined;
  const down = mailboxes.flatMap((box) => (box.sorting_down ? [Number(new Date(box.sorting_down))] : []));
  return {
    sorting,
    sortingDownSince: sorting && down.length > 0 ? new Date(Math.min(...down)).toISOString() : null,
    mailboxes: mailboxes.map((box) => ({
      id: box.id,
      email: box.email,
      problem: box.problem,
      checkedAt: box.checked_at && new Date(box.checked_at).toISOString(),
      stale: box.stale,
      connectedBy: box.connected_by,
    })),
    found,
  };
}

/** POST /api/admin/sales/mailboxes/start — Google's page to allow reading: {url}. */
export const adminStartSalesMailbox: Handler = async (req, _params, deps) => {
  const admin = await requireSalesOrAdmin(req, deps.verifyAccessToken);
  return okPrivate({ url: salesMailOf(deps).authUrl(admin.userId, redirectUri(deps)) });
};

/**
 * POST /api/admin/sales/mailboxes {code, state} — back from Google. Only the
 * admin who started it, within 10 minutes, and only a mailbox at our own
 * domain that isn't the site's own: tickets and support aren't sales.
 * Linking one that's already there replaces its token.
 */
export const adminConnectSalesMailbox: Handler = async (req, _params, deps) => {
  const admin = await requireSalesOrAdmin(req, deps.verifyAccessToken);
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
 * added go. An admin can disconnect any; someone with only the sales role only
 * one they linked (404 for anyone else's). Already gone is fine.
 */
export const adminDisconnectSalesMailbox: Handler<{ mailboxId: string }> = async (req, { mailboxId }, deps) => {
  const caller = await requireSalesOrAdmin(req, deps.verifyAccessToken);
  // Null for an admin: any mailbox.
  const onlyBy = caller.isAdmin ? null : caller.userId;
  const [box] = isUuid(mailboxId)
    ? await deps.db.query<{ email: string; token: string }>(
        `with mine as (select id from private.sales_mailboxes where id = $1 and ($2::uuid is null or connected_by = $2::uuid)),
         offers as (delete from private.sales_found where mailbox_id in (select id from mine) and state = 'offered')
         delete from private.sales_mailboxes where id in (select id from mine) returning email, refresh_token_encrypted as token`,
        [mailboxId, onlyBy],
      )
    : [];
  // Someone else's, still there: not theirs to stop.
  if (!box && onlyBy && isUuid(mailboxId) && (await deps.db.query(`select 1 from private.sales_mailboxes where id = $1`, [mailboxId])).length > 0) {
    throw new HttpError(404, "That mailbox isn’t one you connected.");
  }
  if (!box) return okPrivate({ revoked: true });
  const revoked = (await deps.salesMail()?.revoke(box.email, box.token)) ?? false;
  if (!revoked) console.error("Sales mailbox unlinked, but Google couldn’t be told.");
  return okPrivate({ revoked });
};

/** POST /api/admin/sales/found/[foundId] {track} adds them to the tracker; {track: null} says they aren't sales. Either way they aren't offered again. 409 if they've since asked us to stop and been deleted. Someone added has their emails read after the response. Only an offer the caller sees (offersOnlyFrom): another's is a 404, as one already done. */
export const adminAnswerSalesFound: Handler<{ foundId: string }> = withSalesPipeline(async (req, { foundId }, deps) => {
  const { db, verifyAccessToken } = deps;
  const admin = await requireSalesOrAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const track = body.track === null ? null : SALES_TRACKS.find((value) => value === body.track);
  if (track === undefined) fail({ track: "Choose hosts, venues, sponsors or funding." });
  if (!/^[0-9a-f]{64}$/.test(foundId)) throw new HttpError(404, "That one’s already done.");
  const [row] = await db.query<{ done: number }>(
    `with f as (
       select * from private.sales_found f where address_hash = $1 and state = 'offered' and ${offerFor(4)} for update
     ), added as (
       insert into private.sales_people (name, org, email, track, email_source, created_by)
       select f.name, f.org, f.email, $2, 'We were already emailing them', $3 from f where $2::text is not null
       on conflict do nothing
     ), closed as (
       update private.sales_found s set state = 'done', email = '', name = '', org = '', track = null, summary = '', mailbox_id = null from f where s.address_hash = f.address_hash
       returning 1
     )
     select count(*)::int as done from closed`,
    [foundId, track, admin.userId, offersOnlyFrom(admin)],
  ).catch((err: unknown) => {
    throw stoppedField(err) ? new HttpError(409, STOPPED) : err;
  });
  if (!row?.done) throw new HttpError(404, "That one’s already done.");
  if (track) {
    deps.defer(async () => {
      await runSalesMail(deps);
    });
  }
  return noContentPrivate();
});

/** Reports, once a day each, a mailbox with no good check for over an hour, and Claude not having sorted one for as long. */
async function reportLastingFailures(deps: Deps, run: SalesMailRun): Promise<void> {
  if (run.mailboxes === 0) return;
  const [now] = await deps.db.query<{ stale: boolean | null; sorting_down: boolean | null }>(
    `select bool_or(${STALE_MAILBOX}) as stale, bool_or(${SORTING_DOWN}) as sorting_down from private.sales_mailboxes`,
  );
  const failures = [
    [now?.stale, "sales-mailbox-stale", "A sales mailbox hasn't been fully read for over an hour"],
    [now?.sorting_down && deps.salesClaude(), "sales-sorting-down", "Claude hasn't sorted sales emails for over an hour"],
  ] as const;
  for (const [failing, key, title] of failures) {
    if (!failing) continue;
    const [turn] = await deps.db.query<{ allowed: boolean }>(`select private.take_platform_rate_limit($1, 1, '1 day') as allowed`, [`ops_notice:${key}`]);
    if (turn?.allowed) await reportOpsNotice(key, title, deps.defer);
  }
}

/** GET /api/cron/sales-mail — Vercel Cron, every 10 minutes. Counts only; does nothing while the link is off. */
export const runSalesMailCron: Handler = async (req, _params, deps) => {
  requireCronSecret(req, deps.cronSecret());
  return withCronMonitor(CRON_MONITORS.salesMail, deps, async () => {
    const run = await runSalesMail(deps);
    await reportLastingFailures(deps, run);
    return okPrivate(run);
  });
};
