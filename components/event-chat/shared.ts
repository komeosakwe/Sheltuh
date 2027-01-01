import { ApiError } from "@/lib/api/client";
import { eventChatEnabled } from "@/lib/event-chat-flag";

/**
 * The chat's page. `slug`: the event's, so the page can show the event (its
 * title, date, image) from its public page; the chat's own API knows only its
 * id. Every way in has it.
 */
export function eventChatHref(eventId: string, slug?: string): string {
  const base = `/messages/events/${encodeURIComponent(eventId)}`;
  return slug ? `${base}?${new URLSearchParams({ event: slug })}` : base;
}

/**
 * The chat is switched off (503 `event_chat_off`) or not set up on this
 * server yet (503 `event_chat_unavailable`): every way in is hidden, never
 * shown broken.
 */
export function isChatSwitchedOff(err: unknown): boolean {
  return err instanceof ApiError && err.status === 503;
}

/** The web's flag (NEXT_PUBLIC_EVENT_CHAT): off, nothing about event chat shows and nothing calls its API. */
export function chatFeatureOn(): boolean {
  return eventChatEnabled();
}

/** The API's `code` on an error body, if any. */
export function errorCode(err: unknown): string | undefined {
  if (!(err instanceof ApiError)) return undefined;
  const code = err.body?.code;
  return typeof code === "string" ? code : undefined;
}

/** The chat's small text buttons under a bubble and in bars ("Try again", "Delete", "Unhide"): 44 to touch, 40 with a fine pointer from 1024. */
export const CHAT_TEXT_BUTTON_CLASS =
  "label-tag inline-flex min-h-11 items-center px-1 underline underline-offset-4 hover:decoration-2 lg-fine:min-h-10";

/**
 * The chat's sheets (join, menus below 640, the steps, rules): a native `<dialog>`, a bottom sheet below 640 with a
 * 1px foreground top edge, centred and 512 wide from 640 (as ReportDialog). `chat-sheet` slides it up (globals.css).
 */
export const CHAT_SHEET_CLASS =
  "chat-sheet mx-0 mt-auto mb-0 max-h-[90dvh] w-full max-w-none overflow-y-auto border-t border-foreground bg-background p-5 text-foreground backdrop:bg-ink/50 sm:m-auto sm:max-w-lg sm:border sm:p-8";

/** The event-chat panel's own target sizes: 44 below 1024 or on a coarse pointer, 40 from 1024 with a fine pointer. */
export const CHAT_ICON_BUTTON_CLASS =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-foreground lg-fine:size-10";

/**
 * An event's photos (…/photos, beside the chat's page). `photo`: opens the viewer on it (docs/design/event-chat.md §9
 * proposal 6; members only, like the album).
 */
export function eventAlbumHref(eventId: string, slug?: string, photoId?: string): string {
  const base = `/messages/events/${encodeURIComponent(eventId)}/photos`;
  const qs = new URLSearchParams();
  if (slug) qs.set("event", slug);
  if (photoId) qs.set("photo", photoId);
  const query = qs.toString();
  return query ? `${base}?${query}` : base;
}
