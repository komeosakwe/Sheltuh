import { requireAdmin, type Caller } from "../auth";
import type { Db } from "../db";
import type { Deps } from "../deps";
import { sendOnboardingEmailsSoon, sendPublishEmailsSoon } from "../email-outbox";
import { HttpError, okPrivate, readJson } from "../http";
import { parseMessageText } from "../message-input";
import { decodeCursor, isUuid, parseLimit, toPage } from "../pagination";
import { ADMIN_PAYOUTS_REQUIRED, payoutsRefused } from "../payouts-refusal";
import { payoutsSchemaMissing } from "../payout-schema";
import { closeProCheckouts } from "../pro-billing";
import { ADMIN_EVENT_SELECT, ADMIN_ORGANISER_SELECT, adminEventSelect, toAdminEvent, toAdminOrganiser } from "../records";
import type { Handler } from "../route";
import { orBeforeTicketHolds } from "../ticket-holds";
import { MAX_TICKETING_REASON_LENGTH, parseTicketing } from "../ticketing-input";
import type {
  AdminEventRecord,
  AdminOrganiserRecord,
  AdminSummary,
  EventStatus,
  OrganiserStatus,
  SuspendOrganiserResult,
  TicketHoldsState,
} from "../types";
import { upcomingPageQuery } from "../upcoming-page";
import { fail, requireString } from "../validation";
import { requireEventForAdmin } from "./event-queries";

const ORGANISER_STATUSES: OrganiserStatus[] = ["pending", "approved", "rejected"];
const EVENT_STATUSES: EventStatus[] = ["draft", "pending_review", "published", "rejected"];

async function requireReason(req: Request): Promise<string> {
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const reason = requireString(body.reason, "reason", errors, 1000);
  if (Object.keys(errors).length > 0) fail(errors);
  return reason;
}

// ---------------------------------------------------------------------------
// Organiser applications
// ---------------------------------------------------------------------------

/** The admin view of one organiser (with its newest log entries), or undefined. */
async function findAdminOrganiser(db: Db, organiserId: string): Promise<AdminOrganiserRecord | undefined> {
  const [row] = await db.query(`${ADMIN_ORGANISER_SELECT} where o.id = $1`, [organiserId]);
  return row ? toAdminOrganiser(row) : undefined;
}

/** Longest admin organiser search text (longer input is cut, as in the public event search). */
export const MAX_ORGANISER_SEARCH_LENGTH = 100;

/**
 * Folds text for the admin organiser search: compatibility-decomposed
 * (NFKD, so "ＣＡＦＥ" is "CAFE"), combining diacritical marks (U+0300–U+036F)
 * removed, lower-cased. ORGANISER_SEARCH_FOLD is the same in SQL, applied to
 * the columns; the two must stay in step.
 */
export function foldOrganiserSearch(text: string): string {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export const ORGANISER_SEARCH_FOLD = (column: string) =>
  `lower(regexp_replace(normalize(coalesce(${column}, ''), NFKD), '[\\u0300-\\u036f]', '', 'g'))`;

/** A LIKE pattern matching `text` anywhere, its wildcards (and the escape character) matched literally. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/** Longest admin event search text (longer input is cut, as in the organiser search). */
export const MAX_EVENT_SEARCH_LENGTH = 100;

/**
 * An admin search parameter as the SQL compares it: control characters
 * (C0, DEL, C1) removed (Postgres text can't hold NUL, and none of them can
 * match a name or title), trimmed, cut to `maxLength`, then folded
 * (foldOrganiserSearch). Empty: no search.
 */
export function parseAdminSearch(raw: string | null, maxLength: number): string {
  const cleaned = (raw ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim().slice(0, maxLength);
  return foldOrganiserSearch(cleaned).trim();
}

/**
 * An optional boolean query parameter: "1" or "true", "0" or "false";
 * absent or empty is undefined. Anything else is a 400 naming the parameter.
 */
function parseBooleanParam(qs: URLSearchParams, name: string): boolean | undefined {
  const raw = qs.get(name);
  if (raw === null || raw === "") return undefined;
  if (raw === "1" || raw === "true") return true;
  if (raw === "0" || raw === "false") return false;
  throw new HttpError(400, `${name} must be 1 or 0.`, { [name]: "Must be 1 or 0." });
}

/**
 * GET /api/admin/organisers?status=pending&q=&limit=&cursor= — most recently
 * updated first. Each item is an AdminOrganiserRecord: the full record
 * (social handles included) plus its newest 20 profile-edit and takedown log
 * entries.
 *
 * `q` (optional, trimmed, at most MAX_ORGANISER_SEARCH_LENGTH characters)
 * keeps organisers whose name, contact email or social handles (Instagram,
 * TikTok, Facebook page, X) contain it, ignoring case and accents
 * (foldOrganiserSearch); a leading "@" is ignored for the handles. `limit`
 * is 20 by default, at most 50. No index serves the search (a substring of a
 * folded expression can't use a btree, and pg_trgm isn't installed): it
 * scans one status's organisers through organisers_status_updated_idx, a
 * few hundred rows at most for a while.
 */
export const adminListOrganisers: Handler = async (req, _params, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const qs = new URL(req.url).searchParams;
  const status = (qs.get("status") ?? "pending") as OrganiserStatus;
  if (!ORGANISER_STATUSES.includes(status)) {
    throw new HttpError(400, `status must be one of: ${ORGANISER_STATUSES.join(", ")}`);
  }
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));

  const params: unknown[] = [status];
  const where = ["o.status = $1::public.organiser_status"];
  const q = parseAdminSearch(qs.get("q"), MAX_ORGANISER_SEARCH_LENGTH);
  if (q) {
    params.push(containsPattern(q));
    const any = `$${params.length}`;
    const handle = q.replace(/^@+/, "");
    params.push(handle ? containsPattern(handle) : null);
    const h = `$${params.length}`;
    where.push(
      `(${ORGANISER_SEARCH_FOLD("o.display_name")} like ${any}
        or ${ORGANISER_SEARCH_FOLD("o.contact_email")} like ${any}
        or (${h}::text is not null and (
              ${ORGANISER_SEARCH_FOLD("o.instagram_handle")} like ${h}
           or ${ORGANISER_SEARCH_FOLD("o.tiktok_handle")} like ${h}
           or ${ORGANISER_SEARCH_FOLD("o.facebook_page")} like ${h}
           or ${ORGANISER_SEARCH_FOLD("o.x_handle")} like ${h})))`,
    );
  }
  params.push(limit + 1, offset);

  const rows = await db.query(
    `${ADMIN_ORGANISER_SELECT} where ${where.join(" and ")}
     order by o.updated_at desc, o.id limit $${params.length - 1} offset $${params.length}`,
    params,
  );
  return okPrivate(toPage(rows.map(toAdminOrganiser), offset, limit));
};

/**
 * Conditional on the application still being pending, so two admins
 * reviewing at once can't both decide — the second gets a 409.
 */
async function reviewOrganiser(
  admin: Caller,
  organiserId: string,
  deps: Deps,
  decision: { status: "approved" } | { status: "rejected"; reason: string },
) {
  const reason = decision.status === "rejected" ? decision.reason : null;
  const rows = isUuid(organiserId)
    ? await deps.db.query(
        `update public.organisers
         set status = $2::public.organiser_status, rejection_reason = $3, reviewed_by = $4, reviewed_at = now()
         where id = $1 and status = 'pending'
         returning id`,
        [organiserId, decision.status, reason, admin.userId],
      )
    : [];
  if (rows.length === 0) {
    throw new HttpError(409, "This application is no longer pending — it may already have been reviewed.");
  }
  // The approval queued the organiser's next steps (an hour on, by the organisers trigger); this also sends a welcome
  // still waiting from the application (it then goes out in its approved wording).
  if (decision.status === "approved") sendOnboardingEmailsSoon(deps);
  return okPrivate(await findAdminOrganiser(deps.db, organiserId));
}

/** POST /api/admin/organisers/[organiserId]/approve */
export const adminApproveOrganiser: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  return reviewOrganiser(admin, organiserId, deps, { status: "approved" });
};

/** POST /api/admin/organisers/[organiserId]/reject — body { reason } */
export const adminRejectOrganiser: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const reason = await requireReason(req);
  return reviewOrganiser(admin, organiserId, deps, { status: "rejected", reason });
};

/** Longest takedown reason (matches the organiser_profile_edits.reason check constraint). */
export const MAX_SUSPEND_REASON_LENGTH = 500;

const ORGANISER_NOT_FOUND = "Organiser not found.";

/**
 * POST /api/admin/organisers/[organiserId]/suspend — body { reason }. Takes
 * an approved organiser down (private.suspend_organiser, one transaction):
 * status 'rejected' with the reason (shown to the organiser, like a
 * rejection) and the reviewing admin; every published event unpublished
 * (back to draft) and every event waiting for review rejected, each logged in
 * the event moderation log with the reason; and the takedown appended to the
 * organiser's log. Nothing is deleted. Unknown organiser: 404; not approved
 * (including already taken down by another admin): 409.
 */
export const adminSuspendOrganiser: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const reason = parseMessageText(body.reason, "reason", errors, {
    allowLinks: true,
    label: "Reasons",
    maxLength: MAX_SUSPEND_REASON_LENGTH,
  });
  if (Object.keys(errors).length > 0) fail(errors);
  if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);

  const [row] = await deps.db.query<{
    result: "suspended" | "not_approved" | "not_found";
    events_unpublished: number;
    submissions_rejected: number;
  }>(
    `select result, events_unpublished, submissions_rejected from private.suspend_organiser($1, $2, $3)`,
    [organiserId, admin.userId, reason],
  );
  if (row.result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  if (row.result === "not_approved") {
    throw new HttpError(409, "Only an approved organiser can be suspended — this one may already have been suspended.");
  }
  // Their published events are down: their cached pages must not keep showing them.
  if (row.events_unpublished > 0) deps.revalidateEventPages();
  // They can't start paying for Pro now. A subscription they have is left as it is.
  deps.defer(() => closeProCheckouts(deps, organiserId));
  const result: SuspendOrganiserResult = {
    organiser: (await findAdminOrganiser(deps.db, organiserId))!,
    eventsUnpublished: row.events_unpublished,
    submissionsRejected: row.submissions_rejected,
  };
  return okPrivate(result);
};

/**
 * POST /api/admin/organisers/[organiserId]/remove-video — body { reason }.
 * Removes the organiser's featured video, whatever their status
 * (private.admin_remove_featured_video), logged on the organiser's log as a
 * profile edit by the admin with the reason. 200 with the organiser (nothing
 * logged when there was no video); 400 reason; 404 unknown.
 */
export const adminRemoveFeaturedVideo: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const reason = parseMessageText(body.reason, "reason", errors, {
    allowLinks: true,
    label: "Reasons",
    maxLength: MAX_SUSPEND_REASON_LENGTH,
  });
  if (Object.keys(errors).length > 0) fail(errors);
  if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);

  const [row] = await deps.db.query<{ result: "removed" | "unchanged" | "not_found" }>(
    `select private.admin_remove_featured_video($1, $2, $3) as result`,
    [organiserId, admin.userId, reason],
  );
  if (row.result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  return okPrivate((await findAdminOrganiser(deps.db, organiserId))!);
};

/**
 * POST /api/admin/organisers/[organiserId]/remove-logo — body { reason }.
 * Removes the organiser's logo, whatever their status
 * (private.admin_remove_organiser_logo), logged on the organiser's log as a
 * profile edit by the admin with the reason. 200 with the organiser (nothing
 * logged when there was no logo); 400 reason; 404 unknown.
 */
export const adminRemoveOrganiserLogo: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const reason = parseMessageText(body.reason, "reason", errors, {
    allowLinks: true,
    label: "Reasons",
    maxLength: MAX_SUSPEND_REASON_LENGTH,
  });
  if (Object.keys(errors).length > 0) fail(errors);
  if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);

  const [row] = await deps.db.query<{ result: "removed" | "unchanged" | "not_found" }>(
    `select private.admin_remove_organiser_logo($1, $2, $3) as result`,
    [organiserId, admin.userId, reason],
  );
  if (row.result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  return okPrivate((await findAdminOrganiser(deps.db, organiserId))!);
};

/**
 * An admin's removal of part of an organiser's profile, with a reason: one of
 * the private.admin_remove_organiser_* functions, which take (organiser,
 * admin, reason), work at any status, log a `profile_edit` by the admin and
 * return 'removed', 'unchanged' (nothing to remove: nothing logged) or
 * 'not_found'. 200 with the organiser; 400 `fieldErrors.reason` (1–500
 * characters, cleaned like a message); 404 unknown.
 */
function adminProfileRemoval(
  fn: "admin_remove_organiser_cover" | "admin_remove_organiser_custom_tags",
): Handler<{ organiserId: string }> {
  return async (req, { organiserId }, deps) => {
    const admin = await requireAdmin(req, deps.verifyAccessToken);
    const body = await readJson(req);
    const errors: Record<string, string> = {};
    const reason = parseMessageText(body.reason, "reason", errors, {
      allowLinks: true,
      label: "Reasons",
      maxLength: MAX_SUSPEND_REASON_LENGTH,
    });
    if (Object.keys(errors).length > 0) fail(errors);
    if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);

    // `fn` is one of the two names above, never input.
    const [row] = await deps.db.query<{ result: "removed" | "unchanged" | "not_found" }>(
      `select private.${fn}($1, $2, $3) as result`,
      [organiserId, admin.userId, reason],
    );
    if (row.result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
    return okPrivate((await findAdminOrganiser(deps.db, organiserId))!);
  };
}

/**
 * POST /api/admin/organisers/[organiserId]/remove-cover — body { reason }.
 * Removes the organiser's cover image, whatever their status
 * (private.admin_remove_organiser_cover), logged on the organiser's log as a
 * profile edit by the admin with the reason. 200 with the organiser (nothing
 * logged when there was no cover); 400 reason; 404 unknown.
 */
export const adminRemoveOrganiserCover = adminProfileRemoval("admin_remove_organiser_cover");

/**
 * POST /api/admin/organisers/[organiserId]/remove-tags — body { reason }.
 * Clears the organiser's own-word profile chips (`customTags`), whatever
 * their status (private.admin_remove_organiser_custom_tags); the chips from
 * the list stay. Logged on the organiser's log as a profile edit by the admin
 * with the reason. 200 with the organiser (nothing logged when there were
 * none); 400 reason; 404 unknown.
 */
export const adminRemoveOrganiserTags = adminProfileRemoval("admin_remove_organiser_custom_tags");

/**
 * POST /api/admin/organisers/[organiserId]/event-review — body {required,
 * reason}. Turns review of the organiser's events on (`required: true`: their
 * publishes go to the review queue instead of going live) or off
 * (private.set_event_review_required), logged on the organiser's log as a
 * profile edit by the admin with the reason. Any status. 200 with the
 * organiser (unchanged, nothing logged, if it already was so); 400
 * `fieldErrors.required` (not a boolean) or `fieldErrors.reason` (1–500
 * characters, cleaned like a message); 404 unknown.
 */
export const adminSetEventReviewRequired: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  if (typeof body.required !== "boolean") errors.required = "Must be true or false.";
  const reason = parseMessageText(body.reason, "reason", errors, {
    allowLinks: true,
    label: "Reasons",
    maxLength: MAX_SUSPEND_REASON_LENGTH,
  });
  if (Object.keys(errors).length > 0) fail(errors);
  if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);

  const [row] = await deps.db.query<{ result: "updated" | "unchanged" | "not_found" }>(
    `select private.set_event_review_required($1, $2, $3, $4) as result`,
    [organiserId, admin.userId, body.required, reason],
  );
  if (row.result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  return okPrivate((await findAdminOrganiser(deps.db, organiserId))!);
};

// ---------------------------------------------------------------------------
// Event submissions
// ---------------------------------------------------------------------------

/** GET /admin/events?recent=1: published events that went live within this many days. */
export const RECENTLY_PUBLISHED_DAYS = 14;
/** GET /admin/events?edited=1: published events their organiser edited within this many days. */
export const RECENTLY_EDITED_DAYS = 14;

/**
 * GET /api/admin/events?status=pending_review&q=&upcoming=&platformManaged=&recent=&limit=&cursor=
 * — soonest first. Items are AdminEventRecords (EventRecord plus
 * `organiserPlatformManaged`, the trending `curation`, read by a primary
 * key join on private.event_curation: no request per row, and for published
 * events `publishedAt` / `publishedBy`).
 *
 * - `q` (optional; control characters removed, trimmed, at most
 *   MAX_EVENT_SEARCH_LENGTH characters used): the title or the organiser's
 *   name contains it, ignoring case and accents (parseAdminSearch); LIKE
 *   wildcards match literally.
 * - `upcoming` (1/true or 0/false): only events that haven't ended
 *   (`ends_at > now()`, in progress included), or every event. Absent:
 *   true for `status=published` (the live list; past events with `upcoming=0`),
 *   false for every other status (what an admin has to act on, whenever it is).
 * - `platformManaged` (1/true or 0/false): only events of platform-managed
 *   organisers (no owner account: the ones admins check in at the door), or
 *   only of organisers with an account. Absent: both.
 * - `recent` (1/true; `status=published` only, else a 400): published
 *   events that went live (their latest approval, by an admin or by the
 *   organiser) in the last RECENTLY_PUBLISHED_DAYS days, newest first,
 *   ended ones included unless `upcoming=1` is sent. Served by
 *   event_moderation_log_approved_idx (approvals by time).
 * - `edited` (1/true; `status=published` only, not with `recent`, else a
 *   400): published events their organiser changed themselves (an `edited`
 *   log entry by the organiser's own account: a live edit, PATCH
 *   /api/events/{id}/live, or a Who's Going change) in the last
 *   RECENTLY_EDITED_DAYS days, newest edit first, each with
 *   `organiserEditedAt`; ended ones included unless `upcoming=1`. Served by
 *   event_moderation_log_edited_idx (edits by time). What changed is in the
 *   event's log (GET /admin/events/{id}/log).
 *
 * Anything else for a boolean is a 400 (fieldErrors on the parameter).
 * Served by events_status_starts_idx (status, starts_at, id); with
 * `upcoming`, the page's ids come first (upcomingPageQuery: events in progress
 * through events_status_ends_idx, not started ones through the starts
 * index), so ended events aren't walked. The search has no index (a
 * substring of a folded expression, as for organisers) and filters one
 * status's rows.
 */
export const adminListEvents: Handler = async (req, _params, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const qs = new URL(req.url).searchParams;
  const status = (qs.get("status") ?? "pending_review") as EventStatus;
  if (!EVENT_STATUSES.includes(status)) {
    throw new HttpError(400, `status must be one of: ${EVENT_STATUSES.join(", ")}`);
  }
  const recent = parseBooleanParam(qs, "recent") ?? false;
  if (recent && status !== "published") {
    throw new HttpError(400, "recent needs status=published.", { recent: "Only with status=published." });
  }
  const edited = parseBooleanParam(qs, "edited") ?? false;
  if (edited && (status !== "published" || recent)) {
    throw new HttpError(400, "edited needs status=published, without recent.", {
      edited: "Only with status=published, and not with recent.",
    });
  }
  const upcoming = parseBooleanParam(qs, "upcoming") ?? (status === "published" && !recent && !edited);
  const platformManaged = parseBooleanParam(qs, "platformManaged");
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));

  const params: unknown[] = [status];
  const where = ["e.status = $1::public.event_status"];
  if (platformManaged !== undefined) {
    where.push(platformManaged ? "o.owner_user_id is null" : "o.owner_user_id is not null");
  }
  const q = parseAdminSearch(qs.get("q"), MAX_EVENT_SEARCH_LENGTH);
  if (q) {
    params.push(containsPattern(q));
    const n = `$${params.length}`;
    where.push(`(${ORGANISER_SEARCH_FOLD("e.title")} like ${n} or ${ORGANISER_SEARCH_FOLD("o.display_name")} like ${n})`);
  }
  if (recent) {
    if (upcoming) where.push("e.ends_at > now()");
    params.push(RECENTLY_PUBLISHED_DAYS, limit + 1, offset);
    const n = params.length;
    // Each event's latest approval in the window (a later one can only be in the window too).
    const rows = await db.query(
      `${ADMIN_EVENT_SELECT}
         join (select l.event_id, max(l.created_at) as approved_at
                 from public.event_moderation_log l
                where l.action = 'approved' and l.created_at > now() - make_interval(days => $${n - 2}::int)
                group by l.event_id) ra on ra.event_id = e.id
        where ${where.join(" and ")}
        order by ra.approved_at desc, e.id limit $${n - 1} offset $${n}`,
      params,
    );
    return okPrivate(toPage(rows.map(toAdminEvent), offset, limit));
  }
  if (edited) {
    if (upcoming) where.push("e.ends_at > now()");
    params.push(RECENTLY_EDITED_DAYS, limit + 1, offset);
    const n = params.length;
    // Each event's latest edit by its organiser's own account in the window (event_moderation_log_edited_idx).
    const rows = await db.query(
      `${adminEventSelect("re.edited_at as organiser_edited_at")}
         join (select l.event_id, max(l.created_at) as edited_at
                 from public.event_moderation_log l
                 join public.events le on le.id = l.event_id
                 join public.organisers lo on lo.id = le.organiser_id
                where l.action = 'edited' and l.created_at > now() - make_interval(days => $${n - 2}::int)
                  and l.actor_id = lo.owner_user_id
                group by l.event_id) re on re.event_id = e.id
        where ${where.join(" and ")}
        order by re.edited_at desc, e.id limit $${n - 1} offset $${n}`,
      params,
    );
    const items: AdminEventRecord[] = rows.map((row) => ({
      ...toAdminEvent(row),
      organiserEditedAt: new Date(row.organiser_edited_at as string | Date).toISOString(),
    }));
    return okPrivate(toPage(items, offset, limit));
  }

  params.push(limit + 1, offset);
  const limitParam = `$${params.length - 1}`;
  const offsetParam = `$${params.length}`;

  const rows = await db.query(
    upcoming
      ? upcomingPageQuery(ADMIN_EVENT_SELECT, where, limitParam, offsetParam)
      : `${ADMIN_EVENT_SELECT} where ${where.join(" and ")}
         order by e.starts_at, e.id limit ${limitParam} offset ${offsetParam}`,
    params,
  );
  return okPrivate(toPage(rows.map(toAdminEvent), offset, limit));
};

// ---------------------------------------------------------------------------
// Summary (the admin hub's counts)
// ---------------------------------------------------------------------------

/** "Starts soon" for a pending submission: within this many hours (and not ended). */
export const PENDING_EVENT_SOON_HOURS = 72;
/** The door check-in window: platform-managed events starting within this many hours (and not ended). */
export const DOOR_EVENT_WINDOW_HOURS = 24;
/** "Published by organisers" on the admin home: within this many hours. */
export const SELF_PUBLISHED_WINDOW_HOURS = 72;

/**
 * GET /api/admin/summary — what's waiting for an admin, as counts (the hub
 * and the admin nav's badges). One read of six aggregates, each served by an
 * index:
 *
 * - reportsOpen: open member reports, and when the oldest was filed
 *   (user_reports_status_created_idx).
 * - eventsPending: events waiting for review; of those not ended, the soonest
 *   start and how many start within PENDING_EVENT_SOON_HOURS
 *   (events_status_starts_idx).
 * - organisersPending: organiser applications waiting for review, and the
 *   oldest one's last update (its submission or resubmission;
 *   organisers_status_updated_idx).
 * - emailsFailed / emailsRetrying: ticket emails (the jobs GET /admin/emails
 *   lists: the ones with an order) that gave up, or are waiting for another
 *   attempt after at least one failed (email_outbox_status_created_idx).
 * - doorEvents: published, Sheltüh-ticketed events of platform-managed
 *   organisers (the ones only admins check in) that haven't ended and start
 *   within DOOR_EVENT_WINDOW_HOURS (events_status_ends_idx).
 * - transfersOpen: organiser payouts that need an admin: transfers `failed` or
 *   `held` (order_transfers_status_idx; the retrying ones fix themselves). A
 *   second small read, 0 while 20261119000000_delayed_payouts.sql isn't applied.
 * - eventsPublishedByOrganisers: events still published whose latest
 *   approval within SELF_PUBLISHED_WINDOW_HOURS was made by the organiser's
 *   own account (POST /api/events/{id}/publish), for admins to check after
 *   the fact (event_moderation_log_approved_idx, then events by primary key).
 *
 * Counts only: no titles, names or addresses.
 */
export const adminSummary: Handler = async (req, _params, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const transfersOpen = openTransferCount(db);
  const [row] = await db.query<{
    reports_open: number;
    reports_oldest_at: Date | string | null;
    events_pending: number;
    events_pending_soonest: Date | string | null;
    events_pending_soon: number;
    organisers_pending: number;
    organisers_pending_oldest_at: Date | string | null;
    emails_failed: number;
    emails_retrying: number;
    door_events: number;
    self_published: number;
  }>(
    `select r.reports_open, r.reports_oldest_at,
            ev.events_pending, ev.events_pending_soonest, ev.events_pending_soon,
            og.organisers_pending, og.organisers_pending_oldest_at,
            em.emails_failed, em.emails_retrying,
            dr.door_events, sp.self_published
       from (select count(*)::int as reports_open, min(created_at) as reports_oldest_at
               from private.user_reports where status = 'open') r,
            (select count(*)::int as events_pending,
                    min(starts_at) filter (where ends_at > now()) as events_pending_soonest,
                    count(*) filter (where ends_at > now() and starts_at <= now() + make_interval(hours => $1::int))::int
                      as events_pending_soon
               from public.events where status = 'pending_review') ev,
            (select count(*)::int as organisers_pending, min(updated_at) as organisers_pending_oldest_at
               from public.organisers where status = 'pending') og,
            (select count(*) filter (where status = 'failed')::int as emails_failed,
                    count(*) filter (where status = 'pending' and attempts > 0)::int as emails_retrying
               from private.email_outbox
              where status in ('failed', 'pending') and order_id is not null) em,
            (select count(*)::int as door_events
               from public.events e join public.organisers o on o.id = e.organiser_id
              where e.status = 'published' and e.ends_at > now()
                and e.starts_at <= now() + make_interval(hours => $2::int)
                and e.ticketing_mode = 'sheltuh' and o.owner_user_id is null) dr,
            (select count(*)::int as self_published
               from (select distinct on (l.event_id) l.event_id, l.actor_id
                       from public.event_moderation_log l
                      where l.action = 'approved' and l.created_at > now() - make_interval(hours => $3::int)
                      order by l.event_id, l.id desc) a
               join public.events e on e.id = a.event_id
               join public.organisers o on o.id = e.organiser_id
              where e.status = 'published' and a.actor_id = o.owner_user_id) sp`,
    [PENDING_EVENT_SOON_HOURS, DOOR_EVENT_WINDOW_HOURS, SELF_PUBLISHED_WINDOW_HOURS],
  );
  const at = (value: Date | string | null) => (value === null ? null : new Date(value).toISOString());
  const summary: AdminSummary = {
    reportsOpen: { count: row.reports_open, oldestAt: at(row.reports_oldest_at) },
    eventsPending: {
      count: row.events_pending,
      soonestStartsAt: at(row.events_pending_soonest),
      startingSoon: row.events_pending_soon,
      startingSoonHours: PENDING_EVENT_SOON_HOURS,
    },
    organisersPending: { count: row.organisers_pending, oldestAt: at(row.organisers_pending_oldest_at) },
    emailsFailed: { count: row.emails_failed },
    emailsRetrying: { count: row.emails_retrying },
    doorEvents: { count: row.door_events, windowHours: DOOR_EVENT_WINDOW_HOURS },
    eventsPublishedByOrganisers: { count: row.self_published, windowHours: SELF_PUBLISHED_WINDOW_HOURS },
    transfersOpen: { count: await transfersOpen },
  };
  return okPrivate(summary);
};

/** Organiser transfers that are failed or held (the ones that need an admin). 0 before the delayed payouts migration is applied. */
async function openTransferCount(db: Db): Promise<number> {
  try {
    const [row] = await db.query<{ n: number }>(
      `select count(*)::int as n from private.order_transfers where status in ('failed', 'held')`,
    );
    return row.n;
  } catch (err) {
    if (!(await payoutsSchemaMissing(db, err))) throw err;
    return 0;
  }
}

interface Moderation {
  from: EventStatus;
  to: EventStatus;
  action: "approved" | "rejected" | "unpublished";
}

async function moderateEvent(
  admin: Caller,
  eventId: string,
  deps: Deps,
  { from, to, action }: Moderation,
  reason: string | null = null,
) {
  await requireEventForAdmin(deps.db, eventId);
  // Publishing needs the organiser to be approved. Its row is share-locked
  // first (private.suspend_organiser locks it for update, then the events),
  // so a takedown and an approval can't interleave: an approval after a
  // takedown is refused here, and a takedown after an approval unpublishes
  // the event. null: the organiser isn't approved.
  const guard =
    to === "published"
      ? `exists (select 1 from public.events e join public.organisers o on o.id = e.organiser_id
                  where e.id = $1 and o.status = 'approved' for share of o)`
      : "true";
  let row: { moved: boolean | null };
  try {
    [row] = await deps.db.query<{ moved: boolean | null }>(
      `select case when ${guard} then
         private.transition_event($1, array[$2::public.event_status], $3::public.event_status,
           $4::public.moderation_action, $5, $6) end as moved`,
      [eventId, from, to, action, admin.userId, reason],
    );
  } catch (err) {
    // Publishing a paid event whose organiser has no payouts (any more):
    // events_paid_tickets_need_payouts.
    payoutsRefused(err, ADMIN_PAYOUTS_REQUIRED);
  }
  if (row.moved === null) {
    throw new HttpError(409, "This event's organiser isn't approved (they may have been suspended), so it can't be published.");
  }
  if (!row.moved) {
    throw new HttpError(409, `This event is no longer ${from.replace("_", " ")} — it may already have been reviewed.`);
  }
  // Published (again): if it has tickets left, its waitlist may have been
  // notified (private.notify_waitlist); the first time, the organiser's
  // followers (private.notify_followers).
  if (to === "published") sendPublishEmailsSoon(deps);
  // Published or taken down: the event's cached page changes (a rejection was never public).
  if (to === "published" || from === "published") deps.revalidateEventPages();
  return okPrivate(await requireEventForAdmin(deps.db, eventId));
}

/** POST /api/admin/events/[eventId]/approve — publishes it. */
export const adminApproveEvent: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  return moderateEvent(admin, eventId, deps, { from: "pending_review", to: "published", action: "approved" });
};

/** POST /api/admin/events/[eventId]/reject — body { reason } */
export const adminRejectEvent: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const reason = await requireReason(req);
  return moderateEvent(admin, eventId, deps, { from: "pending_review", to: "rejected", action: "rejected" }, reason);
};

/** Longest unpublish reason (as a takedown's). */
export const MAX_UNPUBLISH_REASON_LENGTH = 500;

/** The review switch's logged reason when an unpublish turns it on without a reason of its own. */
export const UNPUBLISH_REVIEW_FUTURE_REASON = "Turned on when an admin unpublished one of their events.";

/**
 * POST /api/admin/events/[eventId]/unpublish — body {reason?, reviewFuture?}.
 * Back to draft, not deleted, so the organiser can send it again (it then
 * goes to the review queue, never straight live: private.publish_event). The
 * optional reason (1–500 characters, cleaned like a message; absent, null or
 * blank: none) is logged with the `unpublished` entry and stored as the
 * event's `rejectionReason`, which the organiser sees. `reviewFuture: true`
 * (optional; absent or null: false) also turns on review of the organiser's
 * events (`eventReviewRequired`, as POST /admin/organisers/{id}/event-review
 * does, logged on the organiser's log as "Event unpublished: <reason>", or
 * UNPUBLISH_REVIEW_FUTURE_REASON without one), in the same transaction
 * (private.admin_unpublish_event). 400 `fieldErrors.reason` /
 * `fieldErrors.reviewFuture`; 404; 409 not published (nothing changed).
 */
export const adminUnpublishEvent: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  let reason: string | null = null;
  if (body.reason !== undefined && body.reason !== null && !(typeof body.reason === "string" && body.reason.trim() === "")) {
    reason = parseMessageText(body.reason, "reason", errors, {
      allowLinks: true,
      label: "Reasons",
      maxLength: MAX_UNPUBLISH_REASON_LENGTH,
    });
  }
  const reviewFuture = body.reviewFuture === undefined || body.reviewFuture === null ? false : body.reviewFuture;
  if (typeof reviewFuture !== "boolean") errors.reviewFuture = "Must be true or false.";
  if (Object.keys(errors).length > 0) fail(errors);
  if (!reviewFuture) {
    return moderateEvent(admin, eventId, deps, { from: "published", to: "draft", action: "unpublished" }, reason);
  }

  await requireEventForAdmin(deps.db, eventId);
  const [row] = await deps.db.query<{ result: "unpublished" | "not_published" | "not_found" }>(
    `select private.admin_unpublish_event($1, $2, $3, true, $4) as result`,
    [eventId, admin.userId, reason, reason ? `Event unpublished: ${reason}`.slice(0, MAX_UNPUBLISH_REASON_LENGTH) : UNPUBLISH_REVIEW_FUTURE_REASON],
  );
  if (row.result === "not_found") throw new HttpError(404, "Event not found.");
  if (row.result === "not_published") {
    throw new HttpError(409, "This event is no longer published — it may already have been reviewed.");
  }
  deps.revalidateEventPages();
  return okPrivate(await requireEventForAdmin(deps.db, eventId));
};

/** The API's limit for the note on a release of an event's ticket holds (logged, never shown to the organiser). */
export const MAX_RELEASE_HOLDS_REASON_LENGTH = 500;
/** How long new holds are stopped when the request doesn't say, and the most it can say. */
export const STOP_HOLDS_MINUTES = { default: 60, max: 24 * 60 } as const;

type TicketHoldsRow = { orders: number | null; people: number | null; stopped_until: string | Date | null };

const ticketHoldsJson = (row: TicketHoldsRow): TicketHoldsState => ({
  orders: row.orders ?? 0,
  people: row.people ?? 0,
  stoppedUntil: row.stopped_until ? new Date(row.stopped_until).toISOString() : null,
});

/**
 * GET /api/admin/events/[eventId]/release-holds — the event's general
 * admission ticket holds now: 200 `{orders, people, stoppedUntil}` (live ones;
 * `stoppedUntil` null unless new holds are stopped); 401; 403 not an admin;
 * 404 unknown event.
 */
export const adminGetTicketHolds: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  await requireAdmin(req, deps.verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, "Event not found.");
  const [row] = await orBeforeTicketHolds(
    deps.db,
    () =>
      deps.db.query<TicketHoldsRow>(
        `select h.orders, h.people,
                (select s.stopped_until from private.ticket_hold_stops s where s.event_id = e.id and s.stopped_until > now()) as stopped_until
           from public.events e
          cross join lateral (select count(distinct x.order_id)::int as orders, coalesce(sum(x.people), 0)::int as people
                                from private.ticket_holds x where x.event_id = e.id and x.expires_at > now()) h
          where e.id = $1`,
        [eventId],
      ),
    // Before the migration: nothing is ever held.
    () =>
      deps.db.query<TicketHoldsRow>(`select 0 as orders, 0 as people, null as stopped_until from public.events e where e.id = $1`, [
        eventId,
      ]),
  );
  if (!row) throw new HttpError(404, "Event not found.");
  return okPrivate(ticketHoldsJson(row));
};

/**
 * POST /api/admin/events/[eventId]/release-holds — body {reason?, release?,
 * stopMinutes?} (docs/architecture.md, "General admission holds"). In one
 * step (private.admin_release_ticket_holds):
 * - `release` (default true): every general admission hold of the event ends.
 *   The orders stay pending and go to whoever pays first: nothing is
 *   cancelled, failed or refunded, and a buyer mid-payment still gets the
 *   tickets if they're there. False keeps them.
 * - `stopMinutes` (default STOP_HOLDS_MINUTES.default, at most `max`): for that
 *   long, new checkouts hold nothing. 0 lets them hold again.
 * `reason`: 1–500 characters, cleaned like a message. Logged in the event's
 * moderation log as `holds_released`, which isn't in its `moderationLog`. 200
 * `{orders, people, stoppedUntil}` (the live holds released); 400
 * `fieldErrors`; 401; 403 not an admin; 404 unknown event.
 */
export const adminReleaseTicketHolds: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, "Event not found.");
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  let reason: string | null = null;
  if (body.reason !== undefined && body.reason !== null && !(typeof body.reason === "string" && body.reason.trim() === "")) {
    reason = parseMessageText(body.reason, "reason", errors, {
      allowLinks: true,
      label: "Reasons",
      maxLength: MAX_RELEASE_HOLDS_REASON_LENGTH,
    });
  }
  const release = body.release ?? true;
  if (typeof release !== "boolean") errors.release = "Say whether to release the tickets held now.";
  const stopMinutes = body.stopMinutes ?? STOP_HOLDS_MINUTES.default;
  if (typeof stopMinutes !== "number" || !Number.isInteger(stopMinutes) || stopMinutes < 0 || stopMinutes > STOP_HOLDS_MINUTES.max) {
    errors.stopMinutes = `Choose 0 to ${STOP_HOLDS_MINUTES.max} minutes.`;
  }
  if (Object.keys(errors).length > 0) fail(errors);
  type Released = TicketHoldsRow & { result: "done" | "not_found" };
  const [row] = await orBeforeTicketHolds(
    deps.db,
    () =>
      deps.db.query<Released>(
        `select result, orders, people, stopped_until
           from private.admin_release_ticket_holds($1, $2, $3, $4::boolean, make_interval(mins => $5::integer))`,
        [eventId, admin.userId, reason, release, stopMinutes],
      ),
    // Before the migration: nothing is ever held.
    () =>
      deps.db.query<Released>(
        `select case when exists (select 1 from public.events e where e.id = $1) then 'done' else 'not_found' end as result,
                0 as orders, 0 as people, null as stopped_until`,
        [eventId],
      ),
  );
  if (row.result === "not_found") throw new HttpError(404, "Event not found.");
  const state = ticketHoldsJson(row);
  // Counts only: no order or buyer.
  console.info(
    `Admin changed the ticket holds of event ${eventId}: released ${state.orders} orders, ${state.people} people; ` +
      `new holds ${state.stoppedUntil ? `stopped until ${state.stoppedUntil}` : "on"}.`,
  );
  return okPrivate(state);
};

/**
 * PATCH /api/admin/events/[eventId]/ticketing — body {ticketingMode,
 * externalTicketUrl?, externalFree?, externalPriceFromCents?, reason}; ticketingMode is required
 * here (unlike the organiser's form). Sets the event's ticketing
 * whatever its status (organisers can't once the event has been approved),
 * with the organiser's rules for the fields (lib/server/ticketing-input.ts,
 * parseTicketing). Logged in the moderation log as `ticketing_changed`, with
 * the reason and the old and new value of each field changed
 * (private.admin_set_event_ticketing). 200 with the event (unchanged, and
 * nothing logged, when nothing would change); 400 bad fields or reason; 404
 * unknown event; 409 switching to external an event that has orders.
 */
export const adminSetEventTicketing: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  // An id that can't be an event is a 404 before the body is even read.
  if (!isUuid(eventId)) throw new HttpError(404, "Event not found.");
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  // Required here (the organiser's form defaults it to sheltuh): an admin
  // request without it must never quietly turn an external event back.
  if (body.ticketingMode === undefined || body.ticketingMode === null) {
    errors.ticketingMode = "Choose where tickets are sold.";
  }
  const ticketing = parseTicketing(body, errors);
  const reason = parseMessageText(body.reason, "reason", errors, {
    allowLinks: true,
    label: "Reasons",
    maxLength: MAX_TICKETING_REASON_LENGTH,
  });
  if (Object.keys(errors).length > 0) fail(errors);

  const [row] = await deps.db.query<{ result: "updated" | "unchanged" | "not_found" | "has_orders" }>(
    `select private.admin_set_event_ticketing($1, $2, $3, $4, $5, $6, $7) as result`,
    [
      eventId,
      admin.userId,
      ticketing.ticketingMode,
      ticketing.externalTicketUrl,
      ticketing.externalFree,
      ticketing.externalPriceFromCents,
      reason,
    ],
  );
  if (row.result === "not_found") throw new HttpError(404, "Event not found.");
  if (row.result === "has_orders") {
    throw new HttpError(409, "This event has orders, so its tickets can't move to another site.", {
      ticketingMode: "This event has orders.",
    });
  }
  return okPrivate(await requireEventForAdmin(deps.db, eventId));
};
