import type { BlockInput, BlockRecord, EventReportInput, GoingAttendee, ReportInput, ReportReceipt } from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { NotFoundError } from "./events";
import { isUuid } from "./ids";
import { getPage, type ListPage } from "./profile";

/**
 * Other members, for the Who's going list (docs/architecture.md, "Who's Going" and "Messages"): who's on an event's
 * list, reporting one of them, and blocking. All with the account's token; failures are the client's ApiError.
 */

/**
 * Who's on an event's list, oldest first, 50 a page. ApiError 403 for an unconfirmed email, no profile yet or a
 * suspended one; NotFoundError for an id that isn't one.
 */
export async function getAttendees(api: ApiClient, eventId: string, cursor?: string | null, signal?: AbortSignal): Promise<ListPage<GoingAttendee>> {
  if (!isUuid(eventId)) throw new NotFoundError();
  return getPage<GoingAttendee>(api, `/events/${eventId}/going/attendees`, cursor, signal);
}

/** Who's being reported or blocked: the member behind a visible profile, or behind a place on an event's list. */
export type MemberTarget = { profileId: string } | { attendeeId: string };

/** Files a report about a member. ApiError 404 when they can't be seen any more, 429 past 20 a day (one added to an open report counts). */
export function reportMember(api: ApiClient, target: MemberTarget, report: Pick<ReportInput, "reason" | "details">): Promise<ReportReceipt> {
  const body: ReportInput = { ...target, ...report };
  return api.request<ReportReceipt>("/reports", { method: "POST", body });
}

/**
 * Files a report about an event; only Sheltüh sees it. Already reported by this account: this is added to it, and the same answer (200).
 * NotFoundError for an event it can't be about (not published, and no ticket for it); ApiError 400 for the account's
 * own, 429 past 20 a day, 503 `profile_extras_unavailable` on a server that doesn't take them yet.
 */
export async function reportEvent(api: ApiClient, report: EventReportInput): Promise<ReportReceipt> {
  if (!isUuid(report.eventId)) throw new NotFoundError();
  try {
    return await api.request<ReportReceipt>("/reports", { method: "POST", body: report });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) throw new NotFoundError(error.message);
    throw error;
  }
}

/** Who can be blocked: a member as for reports, or a sender in an event chat both are in (src/api/event-chat.ts). */
export type BlockTarget = MemberTarget | { chatMemberId: string };

/**
 * Blocks a member (they aren't told). ApiError 404 when they're blocked already or can't be seen, 429 past 30 a day;
 * by chatMemberId, 400 `cannot_block_host` for the chat's host (don't offer it) and 503 on a server without event chat.
 */
export function blockMember(api: ApiClient, target: BlockTarget): Promise<BlockRecord> {
  const body: BlockInput = target;
  return api.request<BlockRecord>("/blocks", { method: "POST", body });
}

/** The account's own blocks, newest first. */
export function getBlocks(api: ApiClient, cursor?: string | null, signal?: AbortSignal): Promise<ListPage<BlockRecord>> {
  return getPage<BlockRecord>(api, "/blocks", cursor, signal);
}

/** Unblocks (idempotent; 204). */
export async function unblockMember(api: ApiClient, blockId: string): Promise<void> {
  if (!isUuid(blockId)) throw new NotFoundError();
  await api.request<void>(`/blocks/${blockId}`, { method: "DELETE", noContent: true });
}
