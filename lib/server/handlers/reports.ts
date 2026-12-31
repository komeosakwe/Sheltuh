import { requireAdmin, requireCaller, type Caller } from "../auth";
import type { Db } from "../db";
import { createdPrivate, HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { EVENT_CHAT_AUTO_HIDE_REPORTERS, EVENT_CHAT_REPORT_CONTEXT, EVENT_CHAT_TICKET_REQUIRED } from "@/lib/event-chat-rules";
import { isEventChatReport, requireEventChatTables } from "../event-chat";
import { isEventReport, parseEventChatReport, parseEventReport, parseReport, parseResolveReport } from "../message-input";
import { decodeCursor, isUuid, parseLimit, toPage } from "../pagination";
import { profileExtrasReady, requireProfileExtras } from "../profile-extras";
import { adminReportSelect, toAdminReport } from "../records";
import type { Handler } from "../route";
import type { ReportReceipt, ReportStatus } from "../types";
import { fail } from "../validation";
import { logAdminRead } from "./member-profiles";

/**
 * Reports about members (docs/architecture.md, "Messages") and events ("Event
 * reports"), in one admin queue. A member report keeps copies of
 * the reported message, the conversation leading up to it and the reported
 * member's display name, so it survives the messages and either account.
 * Admins review them here and can suspend the reported member in the same
 * step (private.social_suspensions).
 */

/** Reports per member per window: plenty for real problems, too few to flood the queue. */
export const REPORT_RATE_LIMIT = { hits: 20, window: "24 hours" } as const;

const NOT_FOUND = "We couldn't find that conversation, message, member or profile.";
const EVENT_NOT_FOUND = "We couldn't find that event.";
const CHAT_MESSAGE_NOT_FOUND = "We couldn't find that message.";
const REPORT_NOT_FOUND = "Report not found.";
const REPORT_STATUSES: ReportStatus[] = ["open", "actioned", "dismissed"];

interface ReportRow {
  result: string;
  new_report_id: string | null;
  filed_at: string | Date | null;
}

async function fileEventReport(db: Db, caller: Caller, body: Record<string, unknown>): Promise<ReportRow> {
  const input = parseEventReport(body, EVENT_NOT_FOUND);
  await requireProfileExtras(db);
  const [row] = await db.query<ReportRow>(`select * from private.file_event_report($1, $2, $3, $4, $5, $6, $7::interval)`, [
    caller.userId,
    caller.emailVerified && caller.email ? caller.email : null,
    input.eventId,
    input.reason,
    input.details ?? null,
    REPORT_RATE_LIMIT.hits,
    REPORT_RATE_LIMIT.window,
  ]);
  return row;
}

async function fileEventChatReport(db: Db, caller: Caller, body: Record<string, unknown>): Promise<ReportRow> {
  const input = parseEventChatReport(body, CHAT_MESSAGE_NOT_FOUND);
  await requireEventChatTables(db);
  const [row] = await db.query<ReportRow>(`select * from private.file_event_chat_report($1, $2, $3, $4, $5, $6::interval, $7, $8, $9)`, [
    caller.userId,
    input.chatMessageId,
    input.reason,
    input.details ?? null,
    REPORT_RATE_LIMIT.hits,
    REPORT_RATE_LIMIT.window,
    EVENT_CHAT_AUTO_HIDE_REPORTERS,
    EVENT_CHAT_REPORT_CONTEXT,
    EVENT_CHAT_TICKET_REQUIRED,
  ]);
  return row;
}

async function fileMemberReport(db: Db, caller: Caller, body: Record<string, unknown>): Promise<ReportRow> {
  const input = parseReport(body, NOT_FOUND);
  if (input.profileId) {
    // Profile ids are only ever shown to verified members.
    if (!caller.emailVerified) throw new HttpError(404, NOT_FOUND);
    const [row] = await db.query<ReportRow>(`select * from private.file_profile_report($1, $2, $3, $4, $5, $6::interval)`, [
      caller.userId,
      input.profileId,
      input.reason,
      input.details ?? null,
      REPORT_RATE_LIMIT.hits,
      REPORT_RATE_LIMIT.window,
    ]);
    return row;
  }
  const [row] = await db.query<ReportRow>(`select * from private.file_report($1, $2, $3, $4::bigint, $5, $6, $7, $8::interval)`, [
    caller.userId,
    input.conversationId ?? null,
    input.attendeeId ?? null,
    input.messageId ?? null,
    input.reason,
    input.details ?? null,
    REPORT_RATE_LIMIT.hits,
    REPORT_RATE_LIMIT.window,
  ]);
  return row;
}

/**
 * POST /api/reports {conversationId, messageId?} | {attendeeId} | {profileId},
 * {reason, details?}. Signed in is enough: reporting is never gated on
 * verification (a profileId is only ever shown to verified members, so it
 * needs one). A profile report copies the bio, Instagram handle and photo,
 * and is only for a profile the caller can see now, or a member they've
 * blocked (the same 404 otherwise). One open profile report per reporter and
 * member: another is answered 200 with the open one, and a new reason or
 * details are added to it (counted in the daily limit, 429 past it).
 *
 * Or {eventId, reason, details?}: an event, with its own reasons
 * (EVENT_REPORT_REASONS). A published one, or one the caller has a ticket or
 * refunded order for (404 otherwise); not their own (400). Likewise one open
 * report per reporter and event. Only admins ever see it: no organiser route
 * reads reports, and the queue doesn't say who made it.
 *
 * Or {chatMessageId, reason, details?}: a message in an event chat the caller
 * is (or was) in, with the member reasons (docs/architecture.md, "Event
 * chat"). Copies the message, up to 5 messages either side and the sender's
 * display name; one open report per reporter and message (another adds to
 * it); EVENT_CHAT_AUTO_HIDE_REPORTERS different members hide it until an admin
 * looks (counting only reporters in the chat since before it was sent, still
 * holding a ticket, not suspended; never the host's own message). 404 for a message they can't have seen, 400 their own; 503
 * `event_chat_unavailable` before the migration.
 */
export const createReport: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const body = await readJson(req);
  const chat = isEventChatReport(body);
  const event = !chat && isEventReport(body);
  const row = chat
    ? await fileEventChatReport(db, caller, body)
    : event
      ? await fileEventReport(db, caller, body)
      : await fileMemberReport(db, caller, body);
  switch (row.result) {
    case "filed":
    case "already_open":
      break;
    case "not_found":
      throw new HttpError(404, chat ? CHAT_MESSAGE_NOT_FOUND : event ? EVENT_NOT_FOUND : NOT_FOUND);
    case "self":
      throw new HttpError(
        400,
        chat ? "You can't report your own message." : event ? "You can't report your own event." : "You can't report yourself.",
      );
    case "rate_limited":
      throw tooManyRequests(
        "You've sent a lot of reports today. Email support@sheltuh.com.au if it's urgent.",
        windowSeconds(REPORT_RATE_LIMIT.window),
      );
    default:
      throw new Error(`Unexpected file_report result: ${row.result}`);
  }
  const receipt: ReportReceipt = {
    reportId: row.new_report_id as string,
    createdAt: new Date(row.filed_at as string | Date).toISOString(),
  };
  // A profile or event the caller already has an open report about: that report, with this added to it (200).
  return row.result === "already_open" ? okPrivate(receipt) : createdPrivate(receipt);
};

/** GET /api/admin/reports?status=open&cursor — open ones oldest first; resolved ones most recently resolved first. */
export const adminListReports: Handler = async (req, _params, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const qs = new URL(req.url).searchParams;
  const status = (qs.get("status") ?? "open") as ReportStatus;
  if (!REPORT_STATUSES.includes(status)) {
    throw new HttpError(400, `status must be one of: ${REPORT_STATUSES.join(", ")}`);
  }
  const limit = parseLimit(qs.get("limit"));
  const offset = decodeCursor(qs.get("cursor"));
  const order = status === "open" ? "r.created_at, r.id" : "r.resolved_at desc, r.id";
  const rows = await db.query(`${adminReportSelect(await profileExtrasReady(db))} where r.status = $1 order by ${order} limit $2 offset $3`, [
    status,
    limit + 1,
    offset,
  ]);
  return okPrivate(toPage(rows.map(toAdminReport), offset, limit));
};

/** GET /api/admin/reports/[reportId] — admin: one report as it is now, as in the list. */
export const adminGetReport: Handler<{ reportId: string }> = async (req, { reportId }, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const [row] = isUuid(reportId)
    ? await db.query(`${adminReportSelect(await profileExtrasReady(db))} where r.id = $1`, [reportId])
    : [];
  if (!row) throw new HttpError(404, REPORT_NOT_FOUND);
  return okPrivate(toAdminReport(row));
};

/**
 * POST /api/admin/reports/[reportId]/resolve {action: "dismiss" | "suspend" | "action", note?, additionsSeen?}.
 * An event report is dismissed or closed as dealt with (`action`, which
 * changes nothing else); any other, dismissed or its member suspended. 400 on
 * `action` for the wrong one.
 * Only an open report can be resolved (409 otherwise), so two admins can't
 * both act on one. With `additionsSeen` (how many `additions` the admin was
 * looking at), one that has more now stays open: 409 `report_changed`.
 */
export const adminResolveReport: Handler<{ reportId: string }> = async (
  req,
  { reportId },
  { db, verifyAccessToken },
) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  const input = parseResolveReport(await readJson(req));
  if (!isUuid(reportId)) throw new HttpError(404, REPORT_NOT_FOUND);

  // Only event reports take it, and there are none without the migration.
  if (input.action === "action") await requireProfileExtras(db);
  const args = [reportId, admin.userId, input.action, input.note ?? null];
  // Nothing can be added to a report without the migration.
  const [{ result }] = (await profileExtrasReady(db))
    ? await db.query<{ result: string }>(`select private.resolve_report_seen($1, $2, $3, $4, $5) as result`, [
        ...args,
        input.additionsSeen ?? null,
      ])
    : await db.query<{ result: string }>(`select private.resolve_report($1, $2, $3, $4) as result`, args);
  if (result === "not_found") throw new HttpError(404, REPORT_NOT_FOUND);
  if (result === "not_open") throw new HttpError(409, "This report has already been resolved.");
  if (result === "changed") {
    throw new HttpError(409, "Something was added to this report. Read it before you close it.", undefined, {
      code: "report_changed",
    });
  }
  if (result === "not_applicable") {
    fail({ action: input.action === "suspend" ? "An event report has no member to suspend." : "Dismiss this, or suspend the member." });
  }
  if (result !== "resolved") throw new Error(`Unexpected resolve_report result: ${result}`);

  const [row] = await db.query(`${adminReportSelect(await profileExtrasReady(db))} where r.id = $1`, [reportId]);
  return okPrivate(toAdminReport(row));
};

/**
 * GET /api/admin/reports/[reportId]/avatar — admin: the copy of the photo a
 * profile report took (it outlives the member's photo). Never cached.
 */
export const adminGetReportAvatar: Handler<{ reportId: string }> = async (req, { reportId }, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  if (!isUuid(reportId)) throw new HttpError(404, REPORT_NOT_FOUND);
  // The copy is stored once per distinct photo (private.report_photos); reports made before that keep it inline.
  const [row] = await db.query<{ data: Uint8Array }>(
    `select coalesce(ph.image, r.reported_avatar) as data
       from private.user_reports r
       left join private.report_photos ph on ph.sha256 = r.reported_avatar_sha256
      where r.id = $1 and coalesce(ph.image, r.reported_avatar) is not null`,
    [reportId],
  );
  if (!row) throw new HttpError(404, "No photo on this report.");
  logAdminRead(admin.userId, `the photo copy on report ${reportId}`);
  return copyResponse(row.data);
};

/** GET /api/admin/reports/[reportId]/cover — admin: a profile report's copy of the cover, likewise. */
export const adminGetReportCover: Handler<{ reportId: string }> = async (req, { reportId }, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  if (!isUuid(reportId)) throw new HttpError(404, REPORT_NOT_FOUND);
  const [row] = (await profileExtrasReady(db))
    ? await db.query<{ data: Uint8Array }>(
        `select ph.image as data
           from private.user_reports r join private.report_photos ph on ph.sha256 = r.reported_cover_sha256
          where r.id = $1`,
        [reportId],
      )
    : [];
  if (!row) throw new HttpError(404, "No cover on this report.");
  logAdminRead(admin.userId, `the cover copy on report ${reportId}`);
  return copyResponse(row.data);
};

function copyResponse(data: Uint8Array): Response {
  return new Response(new Uint8Array(data), {
    headers: {
      "content-type": "image/webp",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "cross-origin-resource-policy": "same-origin",
    },
  });
}
