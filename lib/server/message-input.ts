import { EVENT_PHOTO_REPORT_REASONS, EVENT_REPORT_REASONS, type ResolveReportInput } from "@/lib/api/types";
import { HttpError } from "./http";
import { isUuid } from "./pagination";
import { containsLink, tooManyMarks } from "./profile-input";
import type { EventReportReason, PhotoReportReason, ReportReason } from "./types";
import { fail } from "./validation";

/** Mirrors the messages.body check constraint (counted in code points, like char_length). */
export const MAX_MESSAGE_LENGTH = 1000;

/**
 * Longer raw input than this (UTF-16 code units, before any cleaning) is
 * refused before any regex or normalisation runs on it. Generous: 1000
 * emoji are 2000 units, and whitespace that cleaning would strip still fits.
 */
export const MAX_RAW_MESSAGE_LENGTH = MAX_MESSAGE_LENGTH * 4;

export const REPORT_REASONS: ReportReason[] = ["harassment", "spam", "inappropriate", "impersonation", "other"];

// Control characters other than line breaks and tab; every invisible "format"
// character (\p{Cf}: zero-width spaces, bidi overrides, isolates and marks,
// soft hyphens, BOM, ...), which can hide or reorder text, except the
// zero-width (non-)joiners that emoji and several scripts need; and the
// line/paragraph separators. (VS16, U+FE0F, isn't \p{Cf}, so "\u2764\uFE0F" is fine.)
const DISALLOWED = /(?![\n\r\t])\p{Cc}|(?![\u200C\u200D])\p{Cf}|[\u2028\u2029]/u;
// The one legitimate use of \p{Cf} tag characters: emoji tag sequences (the
// flags of England, Scotland and Wales). Removed before the check above.
export const EMOJI_TAG_SEQUENCE = /\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{1,8}\u{E007F}/gu;
// Something visible: a letter, number, punctuation mark or symbol (emoji are symbols).
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** `line` without trailing spaces and tabs. A loop, not /[ \t]+$/, which backtracks quadratically on long runs. */
function trimTrailingSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && (line[end - 1] === " " || line[end - 1] === "\t")) end--;
  return end === line.length ? line : line.slice(0, end);
}

/**
 * Unicode NFC, line endings normalised to \n, trailing spaces and tabs
 * stripped from each line, at most one blank line in a row, trimmed. Every
 * step is linear in the length of `value`.
 */
function normaliseText(value: string): string {
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map(trimTrailingSpaces)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Cleans and checks a plain-text message (see normaliseText). Records an
 * error under `field` and returns "" if it isn't acceptable. Also used for
 * other plain text people write for others to read (an organiser's bio, an
 * admin's takedown reason), with their own `maxLength` (code points, like
 * char_length; default MAX_MESSAGE_LENGTH). Raw input over 4 × maxLength
 * UTF-16 units is refused before any cleaning runs.
 */
export function parseMessageText(
  value: unknown,
  field: string,
  errors: Record<string, string>,
  options: { allowLinks: boolean; label?: string; maxLength?: number },
): string {
  const label = options.label ?? "Messages";
  const maxLength = options.maxLength ?? MAX_MESSAGE_LENGTH;
  const empty = options.label ? "This can't be blank." : "Write a message.";
  const tooLong = `Must be ${maxLength} characters or fewer.`;
  if (typeof value !== "string") {
    errors[field] = empty;
    return "";
  }
  // Before anything else looks at it.
  if (value.length > maxLength * 4) {
    errors[field] = tooLong;
    return "";
  }
  if (DISALLOWED.test(value.replace(EMOJI_TAG_SEQUENCE, ""))) {
    errors[field] = `${label} can't contain control, invisible or text-direction characters.`;
    return "";
  }
  const text = normaliseText(value);
  if (!text || !VISIBLE.test(text)) {
    errors[field] = empty;
    return "";
  }
  if (Array.from(text).length > maxLength) {
    errors[field] = tooLong;
    return "";
  }
  if (tooManyMarks(text)) {
    errors[field] = `${label} can't stack accents or other marks on one character.`;
    return "";
  }
  if (!options.allowLinks && containsLink(text)) {
    errors[field] = "A first message can't include links. You can share them once they reply.";
    return "";
  }
  return text;
}

/** An opaque uuid from the request body. Missing is a 400; malformed can't exist, so it's a 404. */
function optionalId(value: unknown, field: string, errors: Record<string, string>, notFound: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    errors[field] = "Invalid id.";
    return undefined;
  }
  if (!isUuid(value)) throw new HttpError(404, notFound);
  return value;
}

const MESSAGE_ID = /^[1-9][0-9]{0,17}$/;

/** A messageId (a positive integer as a string), or undefined if absent. 400 if malformed. */
export function parseMessageId(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value !== "string" || !MESSAGE_ID.test(value)) fail({ [field]: "Invalid message id." });
  return value;
}

export const MEMBER_UNAVAILABLE = "This member isn't available to message.";

const given = (value: unknown) => value !== undefined && value !== null;

/** POST /api/conversations body: {attendeeId, body} or {profileId, body}. */
export function parseStartConversation(
  body: Record<string, unknown>,
): { attendeeId: string; profileId?: undefined; body: string } | { attendeeId?: undefined; profileId: string; body: string } {
  const errors: Record<string, string> = {};
  if (!given(body.attendeeId) && !given(body.profileId)) errors.attendeeId = "Choose who to message.";
  if (given(body.attendeeId) && given(body.profileId)) errors.attendeeId = "Give attendeeId or profileId, not both.";
  const attendeeId = optionalId(body.attendeeId, "attendeeId", errors, MEMBER_UNAVAILABLE);
  const profileId = optionalId(body.profileId, "profileId", errors, MEMBER_UNAVAILABLE);
  const text = parseMessageText(body.body, "body", errors, { allowLinks: false });
  if (Object.keys(errors).length > 0) fail(errors);
  return attendeeId ? { attendeeId, body: text } : { profileId: profileId as string, body: text };
}

/** POST /api/conversations/{id}/messages body. */
export function parseSendMessage(body: Record<string, unknown>): { body: string } {
  const errors: Record<string, string> = {};
  const text = parseMessageText(body.body, "body", errors, { allowLinks: true });
  if (Object.keys(errors).length > 0) fail(errors);
  return { body: text };
}

/** Exactly one of conversationId / attendeeId / profileId (POST /api/blocks, POST /api/reports). */
export function parseTarget(
  body: Record<string, unknown>,
  notFound: string,
  errors: Record<string, string>,
): { conversationId?: string; attendeeId?: string; profileId?: string } {
  const conversationId = optionalId(body.conversationId, "conversationId", errors, notFound);
  const attendeeId = optionalId(body.attendeeId, "attendeeId", errors, notFound);
  const profileId = optionalId(body.profileId, "profileId", errors, notFound);
  const count = [body.conversationId, body.attendeeId, body.profileId].filter(given).length;
  if (count !== 1) errors.conversationId = "Give exactly one of conversationId, attendeeId or profileId.";
  return { conversationId, attendeeId, profileId };
}

/**
 * The details of a report: optional plain text, as a message (links allowed).
 */
function parseReportDetails(value: unknown, errors: Record<string, string>): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  return parseMessageText(value, "details", errors, { allowLinks: true, label: "Details" }) || undefined;
}

/** Whether a POST /api/reports body is about an event (parseEventReport), not a member (parseReport). */
export const isEventReport = (body: Record<string, unknown>) => given(body.eventId);

/**
 * POST /api/reports body about an event chat message: {chatMessageId, reason, details?}, with the member
 * reasons, and no other target (so never `eventId`: that's an event report).
 */
export function parseEventChatReport(body: Record<string, unknown>, notFound: string) {
  const errors: Record<string, string> = {};
  if ([body.eventId, body.conversationId, body.attendeeId, body.profileId, body.messageId].some(given)) {
    errors.chatMessageId = "Report a chat message on its own.";
  }
  const chatMessageId = optionalId(body.chatMessageId, "chatMessageId", errors, notFound);
  const reason = body.reason;
  if (typeof reason !== "string" || !REPORT_REASONS.includes(reason as ReportReason)) errors.reason = "Choose a reason.";
  const details = parseReportDetails(body.details, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { chatMessageId: chatMessageId as string, reason: reason as ReportReason, details };
}

/**
 * POST /api/reports body about an event album photo: {albumPhotoId, reason, details?}, with the photo reasons
 * (EVENT_PHOTO_REPORT_REASONS), and no other target (so never `eventId`: that's an event report).
 */
export function parseEventPhotoReport(body: Record<string, unknown>, notFound: string) {
  const errors: Record<string, string> = {};
  if ([body.eventId, body.conversationId, body.attendeeId, body.profileId, body.messageId, body.chatMessageId].some(given)) {
    errors.albumPhotoId = "Report a photo on its own.";
  }
  const albumPhotoId = optionalId(body.albumPhotoId, "albumPhotoId", errors, notFound);
  if (!EVENT_PHOTO_REPORT_REASONS.some((r) => r.value === body.reason)) errors.reason = "Choose a reason.";
  const details = parseReportDetails(body.details, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { albumPhotoId: (albumPhotoId as string).toLowerCase(), reason: body.reason as PhotoReportReason, details };
}

/** POST /api/reports body about an event: {eventId, reason, details?}, and no other target. */
export function parseEventReport(body: Record<string, unknown>, notFound: string) {
  const errors: Record<string, string> = {};
  if ([body.conversationId, body.attendeeId, body.profileId, body.messageId].some(given)) {
    errors.eventId = "Report an event or a member, not both.";
  }
  const eventId = optionalId(body.eventId, "eventId", errors, notFound);
  if (!EVENT_REPORT_REASONS.some((r) => r.value === body.reason)) errors.reason = "Choose a reason.";
  const details = parseReportDetails(body.details, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { eventId: eventId as string, reason: body.reason as EventReportReason, details };
}

/** POST /api/reports body about a member. */
export function parseReport(body: Record<string, unknown>, notFound: string) {
  const errors: Record<string, string> = {};
  const target = parseTarget(body, notFound, errors);
  const reason = body.reason;
  if (typeof reason !== "string" || !REPORT_REASONS.includes(reason as ReportReason)) {
    errors.reason = "Choose a reason.";
  }
  let messageId: string | undefined;
  try {
    messageId = parseMessageId(body.messageId, "messageId");
  } catch {
    errors.messageId = "Invalid message id.";
  }
  if (messageId && !target.conversationId && !errors.conversationId) {
    errors.messageId = "A message can only be reported with its conversation.";
  }
  const details = parseReportDetails(body.details, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { ...target, messageId, reason: reason as ReportReason, details };
}

/** POST /api/admin/reports/{id}/resolve body. */
export function parseResolveReport(body: Record<string, unknown>): ResolveReportInput {
  const errors: Record<string, string> = {};
  const action = body.action;
  if (action !== "dismiss" && action !== "suspend" && action !== "action") errors.action = "Choose dismiss, suspend or action.";
  let note: string | undefined;
  if (body.note !== undefined && body.note !== null && body.note !== "") {
    note = parseMessageText(body.note, "note", errors, { allowLinks: true, label: "Notes" }) || undefined;
  }
  // Left out by clients from before it.
  const seen = body.additionsSeen ?? undefined;
  if (seen !== undefined && !(Number.isInteger(seen) && (seen as number) >= 0 && (seen as number) <= 1_000_000)) {
    errors.additionsSeen = "Must be a whole number.";
  }
  if (Object.keys(errors).length > 0) fail(errors);
  return { action: action as ResolveReportInput["action"], note, additionsSeen: seen as number | undefined };
}
