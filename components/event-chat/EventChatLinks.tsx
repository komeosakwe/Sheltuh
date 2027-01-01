"use client";

import Link from "next/link";
import { tallInlineLinkClass } from "@/components/messages/shared";
import { useWhosGoing } from "@/components/whos-going/WhosGoingProvider";
import type { GetToken } from "@/lib/api/client";
import { chatDayMonth, membersText, unreadText } from "@/lib/event-chat-view";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { albumShown, photosText } from "@/components/event-album/album-words";
import { ChatIcon, ChevronRightIcon, PhotosIcon } from "./ChatIcons";
import { eventAlbumHref, eventChatHref } from "./shared";
import { useEventChatEntry, type ChatEntry } from "./useEventChatEntry";

/** The entry row's second line (§5.1): join, members and what's new, or read-only and when it's deleted. */
function entryLine(entry: ChatEntry, timeZone: string): { text: string; fresh?: string } {
  const { state } = entry;
  if (!state.me.member) return { text: "Join to talk with people going" };
  if (state.phase === "read_only") return { text: `Read-only · deleted ${chatDayMonth(state.deletesAt, timeZone)}` };
  const members = membersText(state.memberCount) ?? "Members only";
  return state.me.unreadCount > 0 ? { text: members, fresh: ` · ${unreadText(state.me.unreadCount)} new` } : { text: members };
}

/**
 * The Photos row's line (§5.1), or null when there's no row: members only (the count is theirs), while photos are on
 * (the host always). "48 photos", "Add the first photos" while they can be added, after posting closes "48 photos ·
 * save them by 14 Feb".
 */
export function photosLine(entry: ChatEntry, timeZone: string, now: Date = new Date()): string | null {
  const { state } = entry;
  const album = state.album;
  if (!albumShown(album) || !state.me.member || !(album.enabled || state.me.isHost)) return null;
  const count = album.photoCount ?? 0;
  if (count === 0) return now.getTime() < Date.parse(album.uploadsCloseAt) ? "Add the first photos" : photosText(0);
  if (state.phase === "read_only") return `${photosText(count)} · save them by ${chatDayMonth(album.deletesAt, timeZone)}`;
  return photosText(count);
}

const ROW_CLASS = "flex min-h-12 items-center gap-4 border-t border-surface-border py-3 hover:bg-hover focus-visible:bg-hover";

/**
 * The event page's community links, under Who's Going (docs/design/event-chat.md §5.1): "Event chat" with a line
 * under it, a 48 tall link, and "Photos" for members while the album is on (photosLine). Shown only when they're in the
 * chat or can join it (useEventChatEntry); absent in demo mode, signed out, and whenever the chat is off.
 */
export function EventCommunityLinks({ timeZone = PLATFORM_TIME_ZONE }: { timeZone?: string }) {
  const { mode, event, getToken } = useWhosGoing();
  const entry = useEventChatEntry({ eventId: mode === "live" ? event.id : null, getToken });
  if (!entry) return null;
  const line = entryLine(entry, timeZone);
  const photos = photosLine(entry, timeZone);
  return (
    <nav aria-label="Event community">
      <Link href={eventChatHref(entry.eventId, event.slug)} className={ROW_CLASS}>
        <ChatIcon className="size-6 shrink-0" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="body-m font-semibold">Event chat</span>
          <span className="font-mono text-sm leading-5 text-muted">
            {line.text}
            {line.fresh && <span className="text-foreground">{line.fresh}</span>}
          </span>
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted" />
      </Link>
      {photos && (
        <Link href={eventAlbumHref(entry.eventId, event.slug)} className={ROW_CLASS}>
          <PhotosIcon className="size-6 shrink-0" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="body-m font-semibold">Photos</span>
            <span className="font-mono text-sm leading-5 text-muted">{photos}</span>
          </span>
          <ChevronRightIcon className="size-4 shrink-0 text-muted" />
        </Link>
      )}
    </nav>
  );
}

/**
 * A text link to the chat for the ticket page ("Join the event chat", after Who's Going) and My tickets ("Event
 * chat" on an upcoming card). Shown only when they're in it or can join it.
 */
export function EventChatTextLink({
  eventId,
  slug,
  getToken,
  label,
  memberLabel,
  eventTitle,
  className = tallInlineLinkClass,
}: {
  eventId?: string | null;
  slug?: string | null;
  /** The page's own token getter; without one, the signed-in session's. */
  getToken?: GetToken;
  /** For someone who can join ("Join the event chat"). */
  label: string;
  /** For someone already in it ("Open the event chat"); `label` when absent. */
  memberLabel?: string;
  /** Added for screen readers where several cards sit together. */
  eventTitle?: string;
  className?: string;
}) {
  const auth = useOptionalAuth();
  const token = getToken ?? (auth?.status === "signed-in" ? auth.getAccessToken : undefined);
  const entry = useEventChatEntry({ eventId, slug, getToken: token });
  if (!entry) return null;
  return (
    <Link href={eventChatHref(entry.eventId, slug ?? undefined)} className={className}>
      {entry.state.me.member && memberLabel ? memberLabel : label}
      {eventTitle && <span className="sr-only">, {eventTitle}</span>}
    </Link>
  );
}
