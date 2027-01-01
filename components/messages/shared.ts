import { ApiError } from "@/lib/api/client";
import {
  EVENT_PHOTO_REPORT_REASONS,
  EVENT_REPORT_REASONS,
  type EventReportReason,
  type PhotoReportReason,
  type ReportReason,
} from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";

/** How often an open conversation checks for new messages (while visible and focused). */
export const THREAD_POLL_MS = 10_000;

export const inlineLinkClass = "underline underline-offset-4 hover:decoration-2";
export const tallInlineLinkClass = `inline-flex min-h-11 items-center ${inlineLinkClass}`;

/**
 * A conversation's panel (live and demo), as Latte's Messages frames draw the thread: a 1px
 * border/subtle outline, radius 16, beside the conversation list from 768px (676px tall, 764px
 * from 1024px) with the messages scrolling between the head and the composer; below 768px it's
 * on its own, as tall as its messages, with the composer stuck to the screen's foot.
 */
export const THREAD_PAGE_CLASS =
  "flex min-w-0 flex-1 flex-col rounded-card border border-surface-border md:h-169 md:overflow-hidden lg:h-191";
/** The thread's head: the avatar, name and event, and Report / Block, over a 1px border/subtle line; 16px in, 24px from 768px. */
export const THREAD_HEADER_CLASS = "flex flex-col gap-3 border-b border-surface-border px-4 py-4 md:px-6";
/** The head's row: who and what on the left, the actions on the right; stacked on phones (the 390 frame's head). */
export const THREAD_HEADER_ROW_CLASS = "flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between";
export const THREAD_MESSAGES_CLASS = "flex flex-1 flex-col gap-3 p-4 md:overflow-y-auto md:p-6";
export const COMPOSER_BAR_CLASS =
  "sticky bottom-0 rounded-b-card border-t border-surface-border bg-background px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:static md:px-6 md:pb-4";
/** A thread that isn't showing messages (loading, an error, declined, blocked, gone), in the same panel. */
export const THREAD_STATE_CLASS = "flex min-w-0 flex-1 flex-col items-start gap-6 rounded-card border border-surface-border p-6";
/** The thread's Report and Block (the frames' small outline "View ticket" button, Label/Tag): 36px, 44px to touch below 1024px. */
export const THREAD_ACTION_CLASS = "label-tag min-h-11 px-4 lg:min-h-9";

/** How close to the end (px) still counts as "at the bottom", so a new message scrolls into view. */
const NEAR_END = 200;

/**
 * Brings a thread's end into view. From 768px the messages section is its own scroll container (it
 * scrolls between the head and the composer), so that's what scrolls and what "near the bottom" is
 * measured against; below 768px it grows with its messages and the page scrolls instead. `force`:
 * always (opening the thread, sending); otherwise only if the reader was already near the end
 * (`addedHeight`: how much was just added below, so it doesn't count against them).
 */
/**
 * Whether the reader is at (or within 200px of) a thread's end, measured as scrollThreadToEnd does: the messages
 * section from 768px, where it scrolls on its own, the page below that. `addedHeight`: just added below, not counted.
 */
export function threadNearEnd(section: HTMLElement | null, end: HTMLElement | null, addedHeight = 0): boolean {
  if (!end) return true;
  if (section && section.scrollHeight > section.clientHeight) {
    return section.scrollHeight - section.scrollTop - section.clientHeight - addedHeight <= NEAR_END;
  }
  return end.getBoundingClientRect().top - addedHeight <= window.innerHeight + NEAR_END;
}

export function scrollThreadToEnd(
  section: HTMLElement | null,
  end: HTMLElement | null,
  { force, addedHeight = 0, instant = false }: { force: boolean; addedHeight?: number; instant?: boolean },
): void {
  if (!end) return;
  if (section && section.scrollHeight > section.clientHeight) {
    const fromEnd = section.scrollHeight - section.scrollTop - section.clientHeight - addedHeight;
    if (force || fromEnd <= NEAR_END) section.scrollTop = section.scrollHeight;
    return;
  }
  const nearEnd = end.getBoundingClientRect().top - addedHeight <= window.innerHeight + NEAR_END;
  if (force || nearEnd) end.scrollIntoView?.({ block: "end", behavior: instant ? "instant" : "auto" });
}

export function threadHref(conversationId: string) {
  return `/messages/${encodeURIComponent(conversationId)}`;
}

/** What blocking does, said the same way wherever it's offered, confirmed or explained. */
export const BLOCK_EFFECT =
  "We won’t notify them, but they’ll no longer see your conversation or be able to message you.";

/**
 * The one message for "this person or conversation isn't there for you".
 * Blocked, declined, suspended and deleted all look the same (the API keeps
 * them identical, and so does the UI).
 */
export const UNAVAILABLE_PERSON = "This person can’t be messaged.";

export const REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: "harassment", label: "Harassment or bullying" },
  { value: "spam", label: "Spam or a scam" },
  { value: "inappropriate", label: "Sexual or offensive content" },
  { value: "impersonation", label: "Pretending to be someone else" },
  { value: "other", label: "Something else" },
];

/** Either kind's: `other` reads the same in both. */
export function reportReasonLabel(reason: ReportReason | EventReportReason | PhotoReportReason): string {
  return [...REPORT_REASONS, ...EVENT_REPORT_REASONS, ...EVENT_PHOTO_REPORT_REASONS].find((r) => r.value === reason)?.label ?? reason;
}

/**
 * What went wrong with a messaging action, sorted into what the UI does
 * about it. `field`: shown on the fields they belong to. `unavailable`: the
 * conversation or person has gone (404). `conflict` (409): there's already
 * a conversation (a first message), or a reply is still awaited (sending).
 * Everything else is a `message`. Callers only put a `field` error on a
 * field they have; anything else is shown as `fallback`.
 */
export type MessagingError =
  /** Signed out underneath the page (SessionExpiredError or a 401): sign in again, in place. */
  | { kind: "session"; message: string }
  /** All of the API's field errors; each form shows only the ones for fields it has. */
  | { kind: "field"; fields: Record<string, string> }
  | { kind: "unavailable" }
  | { kind: "conflict"; message: string }
  | { kind: "message"; message: string };

const GENERIC = "Couldn’t send that. Try again.";

/** Maps an error from startConversation / sendMessage / reportMember / blockMember. */
export function messagingError(
  err: unknown,
  { rateLimited, fallback = GENERIC }: { rateLimited: string; fallback?: string },
): MessagingError {
  if (isSessionExpired(err)) return { kind: "session", message: SESSION_EXPIRED_MESSAGE };
  if (!(err instanceof ApiError)) return { kind: "message", message: fallback };
  const fields = err.fieldErrors ?? {};
  switch (err.status) {
    case 0:
      return { kind: "message", message: err.message };
    case 400:
      return Object.keys(fields).length > 0 ? { kind: "field", fields } : { kind: "message", message: err.message };
    case 403:
      // "Verify your email address first." / not going to the same event /
      // "Your profile can't send messages right now." (suspended): each is
      // about the caller, and something they can act on.
      return { kind: "message", message: err.message };
    case 404:
      return { kind: "unavailable" };
    case 409:
      return { kind: "conflict", message: err.message };
    case 429:
      return { kind: "message", message: rateLimited };
    default:
      return { kind: "message", message: fallback };
  }
}

/** The session has gone: no token to refresh, or the API refused the one sent (401). */
export function isSessionExpired(err: unknown): boolean {
  return err instanceof SessionExpiredError || (err instanceof ApiError && err.status === 401);
}

/** The message for a mapped error that isn't handled specially (a stray `field` error is generic). */
export function errorText(mapped: MessagingError, fallback: string): string {
  return mapped.kind === "session" || mapped.kind === "message" || mapped.kind === "conflict" ? mapped.message : fallback;
}

/**
 * A load failure's message: the caller's own 403 is explained, an expired
 * session (ActionErrorNotice adds Sign in); anything else is generic.
 */
export function loadErrorMessage(err: unknown, fallback: string): string {
  if (isSessionExpired(err)) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof ApiError && (err.status === 403 || err.status === 0)) return err.message;
  return fallback;
}
