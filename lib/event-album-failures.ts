/**
 * What a failed album request means (docs/architecture.md, "Event album"): one
 * classifier, shared by the website and the app (mobile/shared-modules.json),
 * so both read every status and code the same way and say the same words.
 * No React, no fetch, no platform: each platform reads its own error types
 * into an AlbumErrorInfo (`AlbumErrorReader`), and this decides the rest.
 * Tests: tests/event-album-failures.test.ts.
 *
 * Each failure says:
 * - `kind`: what happened (the album's own codes, kept apart where a screen
 *   acts differently on them);
 * - `final`: Try again can't help (the file, a cap, a rule, a review);
 * - `stopBatch`: the rest of an upload batch would fail the same way, so it
 *   stops with it (a cap, closed, the daily limit, the session, offline);
 * - `words`: the key of its sentence in ALBUM_FAILURE_WORDS (albumFailureText
 *   says it), chosen by what was being done (`AlbumAction`): a 404 on a photo
 *   is "This photo isn't available any more.", on the album it's about
 *   membership; a 429 while adding is the daily limit, while looking it's
 *   the read limit;
 * - `retryAfterMs`: a 429's or 503's Retry-After, when it was sent.
 */
import { EVENT_ALBUM_MEMBER_PHOTO_CAP } from "./event-album-rules";
import { EVENT_MEDIA_KEEP_DAYS } from "./event-chat-rules";

/** What was being done when it failed: it picks the words (and, for adding, what stops the batch). */
export type AlbumAction = "read" | "upload" | "download" | "delete" | "report" | "moderate" | "settings" | "block";

/** Why a picked photo couldn't be prepared on the device (before anything was sent). */
export type AlbumPrepProblem = "heic" | "unreadable" | "too_large";

/**
 * A failure preparing a photo on the device (shrinking it): the platforms' `prepare` throws it, and the classifier
 * reads it without an adapter.
 */
export class AlbumPhotoPrepError extends Error {
  constructor(public readonly problem: AlbumPrepProblem) {
    super(problem);
    this.name = "AlbumPhotoPrepError";
  }
}

/**
 * A platform's error, as the classifier needs it. Each platform writes an AlbumErrorReader from its own types
 * (the web's ApiError and AlbumPutError, the app's).
 * - `http`: the API answered with an error status (`code`: the body's code; `fieldErrors` as sent).
 * - `put`: the storage refused the upload's PUT (`status` 0: no answer).
 * - `offline`: no connection on this device. `network`: no answer (a timeout, a refused connection).
 * - `session`: signed out (a 401, or no token to be had). `abort`: cancelled here.
 * - `prep`: the photo couldn't be prepared on the device.
 */
export type AlbumErrorInfo =
  | { type: "http"; status: number; code?: string; message?: string; fieldErrors?: Record<string, string>; retryAfterMs?: number | null }
  | { type: "put"; status: number }
  | { type: "offline" }
  | { type: "network" }
  | { type: "session" }
  | { type: "abort" }
  | { type: "prep"; problem: AlbumPrepProblem }
  | { type: "unknown" };

/** Reads a platform's error (anything thrown) into an AlbumErrorInfo. */
export type AlbumErrorReader = (error: unknown) => AlbumErrorInfo;

export type AlbumFailureKind =
  | "session"
  | "offline"
  | "unreachable"
  | "aborted"
  | "heic"
  | "not_photo"
  | "too_large"
  | "caption"
  | "invalid"
  | "since_out_of_range"
  | "no_ticket"
  | "suspended"
  | "forbidden"
  | "gone"
  | "album_off"
  | "chat_locked"
  | "uploads_closed"
  | "album_full"
  | "member_full"
  | "upload_not_received"
  | "under_review"
  | "hidden_by_sheltuh"
  | "conflict"
  | "upload_gone"
  | "put_refused"
  | "rate_limited"
  | "busy"
  | "storage"
  | "unavailable"
  | "other";

/** The album's sentences for failures (docs/design/event-chat.md §5.10, §5.11, §5.14). */
export const ALBUM_FAILURE_WORDS = {
  session: "Your session has expired. Sign in again, then try again.",
  offline: "You’re offline. Check your connection, then try again.",
  network: "Couldn’t upload. Check your connection.",
  unreachable: "Can’t reach Sheltüh. Try again.",
  cancelled: "Cancelled.",
  heic: "This browser can’t open HEIC photos. Save it as a JPEG, then add it.",
  notPhoto: "This file isn’t a photo we can use.",
  tooLarge: "Too large to add.",
  invalid: "That didn’t work. Check it and try again.",
  noTicket: "Only people with a ticket for this event can add photos.",
  suspended: "Your profile can’t take part in event chats right now.",
  forbidden: "You can’t do that here.",
  photoGone: "This photo isn’t available any more.",
  albumGone: "These photos aren’t available. They may have been deleted, or you no longer have a ticket.",
  memberGone: "They’re not in this chat any more.",
  albumOff: "Photos are switched off for this event.",
  chatLocked: "This chat is paused by Sheltüh.",
  closed: "Adding photos has closed.",
  full: "The album is full.",
  memberFull: `You’ve added ${EVENT_ALBUM_MEMBER_PHOTO_CAP} photos, the most for one event.`,
  notReceived: "The photo didn’t finish uploading. Try again.",
  underReview: "It’s under review, so it can’t be deleted yet.",
  hiddenBySheltuh: "Sheltüh hid this photo. Contact support to have it shown again.",
  uploadGone: "That upload ran out of time. Try again.",
  daily: "Too many uploads today. Try again tomorrow.",
  readLimit: "You’re looking at photos very often. Try again in a few minutes.",
  reportLimit: "You’ve sent a lot of reports today. Try again tomorrow.",
  blockLimit: "You’ve blocked a lot of people today. Contact support@sheltuh.com.au if you need help.",
  changeLimit: "You’ve made a lot of changes. Try again later.",
  busy: "Lots of photos are being added right now. Try again later.",
  storage: "Couldn’t reach photo storage. Try again in a minute.",
  paused: "Adding photos is switched off for now.",
  unavailable: "Photos aren’t available right now. Try again later.",
  uploadOther: "Couldn’t add it. Try again.",
  readOther: "Couldn’t load the photos. Try again.",
  downloadOther: "Couldn’t download it. Try again.",
  deleteOther: "Couldn’t delete it. Try again.",
  reportOther: "Couldn’t send the report. Try again.",
  changeOther: "Couldn’t change that. Try again.",
  blockOther: "Couldn’t block. Try again.",
} as const;

export type AlbumFailureWordKey = keyof typeof ALBUM_FAILURE_WORDS;

export interface AlbumFailure {
  kind: AlbumFailureKind;
  /** Try again can't help: the file, a cap, a rule, a review. */
  final: boolean;
  /** The rest of an upload batch would fail the same way: stop it too. */
  stopBatch: boolean;
  /** Its sentence: ALBUM_FAILURE_WORDS[words] (albumFailureText). */
  words: AlbumFailureWordKey;
  /** A 429's or 503's Retry-After in ms, when it was sent. */
  retryAfterMs: number | null;
  /** The API's code, as sent. */
  code?: string;
  /** The HTTP status, for an answer from the API. */
  status?: number;
  /** The API's own sentence for a field it refused (a caption, a report's details), shown instead of `words`. */
  detail?: string;
}

const OTHER_WORDS: Record<AlbumAction, AlbumFailureWordKey> = {
  read: "readOther",
  upload: "uploadOther",
  download: "downloadOther",
  delete: "deleteOther",
  report: "reportOther",
  moderate: "changeOther",
  settings: "changeOther",
  block: "blockOther",
};

const LIMIT_WORDS: Record<AlbumAction, AlbumFailureWordKey> = {
  read: "readLimit",
  download: "readLimit",
  upload: "daily",
  delete: "changeLimit",
  report: "reportLimit",
  moderate: "changeLimit",
  settings: "changeLimit",
  block: "blockLimit",
};

function failure(
  kind: AlbumFailureKind,
  words: AlbumFailureWordKey,
  flags: { final?: boolean; stopBatch?: boolean; retryAfterMs?: number | null; code?: string; status?: number; detail?: string } = {},
): AlbumFailure {
  return {
    kind,
    final: flags.final ?? false,
    stopBatch: flags.stopBatch ?? false,
    words,
    retryAfterMs: flags.retryAfterMs ?? null,
    ...(flags.code !== undefined ? { code: flags.code } : {}),
    ...(flags.status !== undefined ? { status: flags.status } : {}),
    ...(flags.detail !== undefined ? { detail: flags.detail } : {}),
  };
}

/** Whether something thrown is a cancellation (a DOMException or any error named AbortError). */
export function isAbortLike(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

/** An AlbumErrorInfo, for what was being done, as an AlbumFailure. */
export function albumFailureFrom(info: AlbumErrorInfo, action: AlbumAction): AlbumFailure {
  const uploading = action === "upload";
  switch (info.type) {
    case "session":
      return failure("session", "session", { stopBatch: true });
    case "offline":
      return failure("offline", uploading ? "network" : "offline", { stopBatch: true });
    case "network":
      return failure("unreachable", uploading ? "network" : "unreachable");
    case "abort":
      return failure("aborted", "cancelled");
    case "unknown":
      return failure("other", OTHER_WORDS[action]);
    case "prep":
      if (info.problem === "heic") return failure("heic", "heic", { final: true });
      if (info.problem === "too_large") return failure("too_large", "tooLarge", { final: true });
      return failure("not_photo", "notPhoto", { final: true });
    case "put":
      // No answer from the storage: the connection. A 4xx: the signed address was refused (expired, or not as
      // signed), so ask for a new one. A 5xx: the storage is having trouble.
      if (info.status === 0) return failure("unreachable", "network");
      if (info.status >= 400 && info.status < 500) return failure("put_refused", "uploadOther");
      return failure("storage", "storage");
    case "http":
      return httpFailure(info, action);
  }
}

function httpFailure(info: Extract<AlbumErrorInfo, { type: "http" }>, action: AlbumAction): AlbumFailure {
  const { status, code } = info;
  const retryAfterMs = info.retryAfterMs ?? null;
  const flags = (extra: { final?: boolean; stopBatch?: boolean; detail?: string } = {}) => ({ ...extra, code, status, retryAfterMs });
  switch (status) {
    case 0:
      return failure("unreachable", action === "upload" ? "network" : "unreachable", flags());
    case 401:
      return failure("session", "session", flags({ stopBatch: true }));
    case 400: {
      if (code === "since_out_of_range") return failure("since_out_of_range", OTHER_WORDS[action], flags());
      if (code === "unsupported_photo" || info.fieldErrors?.photo) return failure("not_photo", "notPhoto", flags({ final: true }));
      const field = info.fieldErrors?.caption ?? info.fieldErrors?.details ?? info.fieldErrors?.reason;
      if (info.fieldErrors?.caption) return failure("caption", "invalid", flags({ final: true, detail: info.fieldErrors.caption }));
      return failure("invalid", "invalid", flags({ final: true, ...(field ? { detail: field } : {}) }));
    }
    case 403:
      if (code === "no_ticket") return failure("no_ticket", "noTicket", flags({ final: true, stopBatch: true }));
      if (code === "suspended") return failure("suspended", "suspended", flags({ final: true, stopBatch: true }));
      return failure("forbidden", "forbidden", flags({ final: true, stopBatch: true, ...(info.message ? { detail: info.message } : {}) }));
    case 404:
      if (action === "read" || action === "upload") return failure("gone", "albumGone", flags({ final: true, stopBatch: true }));
      if (action === "block") return failure("gone", "memberGone", flags({ final: true }));
      if (action === "settings") return failure("gone", "albumGone", flags({ final: true }));
      return failure("gone", "photoGone", flags({ final: true }));
    case 409:
      switch (code) {
        case "album_off":
          return failure("album_off", "albumOff", flags({ final: true, stopBatch: true }));
        case "chat_locked":
          return failure("chat_locked", "chatLocked", flags({ final: true, stopBatch: true }));
        case "uploads_closed":
          return failure("uploads_closed", "closed", flags({ final: true, stopBatch: true }));
        case "album_full":
          return failure("album_full", "full", flags({ final: true, stopBatch: true }));
        case "member_full":
          return failure("member_full", "memberFull", flags({ final: true, stopBatch: true }));
        case "upload_not_received":
          return failure("upload_not_received", "notReceived", flags());
        case "under_review":
          return failure("under_review", "underReview", flags({ final: true }));
        case "hidden_by_sheltuh":
          return failure("hidden_by_sheltuh", "hiddenBySheltuh", flags({ final: true }));
        default:
          return failure("conflict", OTHER_WORDS[action], flags({ final: true, ...(info.message ? { detail: info.message } : {}) }));
      }
    case 410:
      return failure("upload_gone", "uploadGone", flags());
    case 413:
      return failure("too_large", "tooLarge", flags({ final: true }));
    case 429:
      // Adding: the member's uploads for the day, so the rest stop and Try again waits for tomorrow.
      return failure("rate_limited", LIMIT_WORDS[action], flags(action === "upload" ? { final: true, stopBatch: true } : {}));
    case 503:
      switch (code) {
        case "album_busy":
          return failure("busy", "busy", flags({ stopBatch: true }));
        case "album_storage_unavailable":
          return failure("storage", "storage", flags({ stopBatch: true }));
        case "album_uploads_off":
          return failure("unavailable", "paused", flags({ final: true, stopBatch: true }));
        case "event_album_off":
        case "event_album_unavailable":
          return failure("unavailable", action === "upload" ? "paused" : "unavailable", flags({ final: true, stopBatch: true }));
        default:
          return failure("unreachable", action === "upload" ? "network" : "unreachable", flags());
      }
    default:
      if (status >= 500) return failure("unreachable", action === "upload" ? "storage" : "unreachable", flags());
      return failure("other", OTHER_WORDS[action], flags());
  }
}

/**
 * Anything thrown, for what was being done, as an AlbumFailure: a cancellation and a device-side preparation failure
 * are read here; everything else by the platform's `read`.
 */
export function classifyAlbumError(error: unknown, read: AlbumErrorReader, action: AlbumAction): AlbumFailure {
  if (error instanceof AlbumPhotoPrepError) return albumFailureFrom({ type: "prep", problem: error.problem }, action);
  if (isAbortLike(error)) return albumFailureFrom({ type: "abort" }, action);
  return albumFailureFrom(read(error), action);
}

/** A failure's sentence: the API's own words for a refused field, else the album's. */
export function albumFailureText(failure: Pick<AlbumFailure, "words" | "detail">): string {
  return failure.detail ?? ALBUM_FAILURE_WORDS[failure.words];
}

/** The album's own screens for "not here" (§5.14). */
export type AlbumGone = "unavailable" | "off" | "deleted" | "paused" | "suspended";

export function albumGoneWords(reason: AlbumGone): { title: string; line: string } {
  switch (reason) {
    case "off":
      return { title: "Photos are off for this event", line: "The host has turned them off." };
    case "deleted":
      return { title: "These photos have been deleted", line: `Chats and photos are deleted ${EVENT_MEDIA_KEEP_DAYS} days after the event.` };
    case "paused":
      return { title: "Photos aren’t available right now", line: "Try again later." };
    case "suspended":
      return { title: "These photos aren’t available", line: "Your profile can’t take part in event chats right now." };
    case "unavailable":
      return { title: "These photos aren’t available", line: "They may have been deleted, or you no longer have a ticket." };
  }
}

/** A failed first read of the album, as a screen shows it: sign in again, a "not here" screen, or an error with Try again. */
export type AlbumLoadOutcome = { status: "session" } | { status: "gone"; reason: AlbumGone } | { status: "error"; message: string };

export function albumLoadOutcome(failure: AlbumFailure): AlbumLoadOutcome {
  // Any other 503 (the chat's own switch, or the service) is "not available right now" too.
  if (failure.status === 503 && failure.kind !== "session") return { status: "gone", reason: "paused" };
  switch (failure.kind) {
    case "session":
      return { status: "session" };
    case "gone":
      return { status: "gone", reason: "unavailable" };
    case "album_off":
      return { status: "gone", reason: "off" };
    case "suspended":
      return { status: "gone", reason: "suspended" };
    case "unavailable":
    case "busy":
    case "storage":
      return { status: "gone", reason: "paused" };
    case "rate_limited":
      return { status: "error", message: "Lots of people are here right now. Try again in a minute." };
    case "offline":
      return { status: "error", message: ALBUM_FAILURE_WORDS.offline };
    case "unreachable":
      // No answer at all is the connection; an answer of 5xx is our fault.
      return { status: "error", message: failure.status ? "Something went wrong. Try again." : ALBUM_FAILURE_WORDS.unreachable };
    case "forbidden":
      return { status: "error", message: failure.detail ?? ALBUM_FAILURE_WORDS.forbidden };
    default:
      return { status: "error", message: "Something went wrong. Try again." };
  }
}
