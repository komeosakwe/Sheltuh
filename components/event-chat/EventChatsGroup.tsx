"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import EventArt from "@/components/EventArt";
import { ApiError, type GetToken } from "@/lib/api/client";
import { getEventChat } from "@/lib/api/event-chat";
import { listMyTickets } from "@/lib/api/me";
import { getPublicEventBySlug } from "@/lib/api/public-events";
import type { EventChatState } from "@/lib/api/types";
import { eventChatPhase, eventChatTimes } from "@/lib/event-chat-rules";
import { chatDayMonth, membersText, unreadText } from "@/lib/event-chat-view";
import { assignPoster } from "@/lib/live/assign-poster";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { chatFeatureOn, eventChatHref, isChatSwitchedOff } from "./shared";

/** At most this many of their events are checked for a chat (each costs two reads). */
const MAX_CHATS = 8;

interface ChatRowData {
  eventId: string;
  slug: string;
  title: string;
  imageUrl?: string;
  imageFocus?: { x: number; y: number };
  timeZone: string;
  state: EventChatState;
}

type Load = { status: "loading" } | { status: "hidden" } | { status: "error" } | { status: "ready"; rows: ChatRowData[] };

/**
 * The Inbox's "Event chats" group (docs/design/event-chat.md §5.13): the chats they're in, above their
 * conversations. There's no list of a member's chats in the API yet, so it's read from their tickets: events whose
 * chat is open or read-only now, then each one's chat state (only those they've joined are shown). Hosts' own
 * events aren't tickets, so a host reaches their chat from the event page or the event's manage page. Hidden when
 * the chat is switched off (the flag, or 503), in demo mode (the caller doesn't render it), and with no chats.
 * `onShown` tells the Inbox whether it's showing anything, so it can label the conversations "Messages".
 *
 * Read once, not on every selection: moving between listed chats only clears the unread mark of each one opened
 * (they've read it). Opening a chat that isn't listed (just joined) reads the group again.
 */
export default function EventChatsGroup({
  getToken,
  selectedEventId,
  onShown,
}: {
  getToken: GetToken;
  selectedEventId?: string | null;
  onShown: (shown: boolean) => void;
}) {
  const [load, setLoad] = useState<Load>({ status: chatFeatureOn() ? "loading" : "hidden" });
  const [attempt, setAttempt] = useState(0);
  /** Chats opened while this was shown: read, so no unread mark. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(selectedEventId ? [selectedEventId] : []));
  const [lastSelected, setLastSelected] = useState(selectedEventId);
  if (selectedEventId !== lastSelected) {
    // Following the selection while rendering (React's pattern for state that follows a prop).
    setLastSelected(selectedEventId);
    if (selectedEventId) {
      setOpened((ids) => new Set(ids).add(selectedEventId));
      const listed = load.status === "ready" && load.rows.some((row) => row.eventId === selectedEventId);
      if (!listed && load.status !== "loading") setAttempt((n) => n + 1);
    }
  }
  /** Each slug's event, once read: moving between chats reads only the states again. */
  const events = useRef(new Map<string, Awaited<ReturnType<typeof getPublicEventBySlug>> | null>());

  useEffect(() => {
    if (!chatFeatureOn()) return;
    let cancelled = false;
    async function read(): Promise<Load> {
      const now = new Date();
      const page = await listMyTickets(getToken);
      const slugs: string[] = [];
      for (const item of page.items) {
        if (!item.eventListed || !item.eventSlug || !item.eventStartsAt || !item.eventEndsAt) continue;
        const phase = eventChatPhase(eventChatTimes(item.eventStartsAt, item.eventEndsAt), now);
        if ((phase === "open" || phase === "read_only") && !slugs.includes(item.eventSlug)) slugs.push(item.eventSlug);
        if (slugs.length >= MAX_CHATS) break;
      }
      const found = await Promise.all(
        slugs.map(async (slug): Promise<ChatRowData | null> => {
          if (!events.current.has(slug)) events.current.set(slug, await getPublicEventBySlug(slug).catch(() => null));
          const event = events.current.get(slug);
          if (!event) return null;
          const state = await getEventChat(event.eventId, getToken).catch((err: unknown) => {
            // An event without a chat for them (404): skipped. Anything else (503: switched off) is the group's.
            if (err instanceof ApiError && err.status === 404) return null;
            throw err;
          });
          return state?.me.member
            ? {
                eventId: event.eventId,
                slug: event.slug,
                title: event.title,
                imageUrl: event.imageUrl,
                imageFocus: event.imageFocus,
                timeZone: event.timeZone ?? PLATFORM_TIME_ZONE,
                state,
              }
            : null;
        }),
      );
      const rows = found.filter((row): row is ChatRowData => row !== null);
      return rows.length > 0 ? { status: "ready", rows } : { status: "hidden" };
    }
    read().then(
      (next) => {
        if (cancelled) return;
        setLoad(next);
        onShown(next.status === "ready");
      },
      (err: unknown) => {
        if (cancelled) return;
        // Switched off on the server (503), or not a member who can read tickets (403): nothing to show.
        const quiet = isChatSwitchedOff(err) || (err instanceof ApiError && (err.status === 403 || err.status === 404));
        setLoad(quiet ? { status: "hidden" } : { status: "error" });
        onShown(!quiet);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [getToken, attempt, onShown]);

  if (load.status === "hidden" || load.status === "loading") return null;

  return (
    <div className="flex flex-col gap-2">
      <p className="eyebrow px-4 pt-2 text-muted">Event chats</p>
      {load.status === "error" ? (
        <div className="flex flex-wrap items-center gap-x-3 px-4">
          <p className="label-tag text-muted">Couldn&rsquo;t load your event chats.</p>
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="label-tag inline-flex min-h-11 items-center underline underline-offset-4 hover:decoration-2"
          >
            Try again
          </button>
        </div>
      ) : (
        <ul aria-label="Event chats" className="flex flex-col gap-1">
          {load.rows.map((row) => (
            <EventChatRow key={row.eventId} row={row} selected={row.eventId === selectedEventId} read={opened.has(row.eventId)} />
          ))}
        </ul>
      )}
    </div>
  );
}

function EventChatRow({ row, selected, read }: { row: ChatRowData; selected: boolean; read: boolean }) {
  const { state } = row;
  const unread = state.me.unreadCount > 0 && !selected && !read;
  const readOnly = state.phase === "read_only";
  const line = readOnly
    ? `Read-only · deleted ${chatDayMonth(state.deletesAt, row.timeZone)}`
    : unread
      ? `${unreadText(state.me.unreadCount)} new`
      : (membersText(state.memberCount) ?? "Members only");
  return (
    <li data-event-chat-id={row.eventId}>
      <Link
        href={eventChatHref(row.eventId, row.slug)}
        aria-current={selected ? "page" : undefined}
        className={`flex min-h-11 items-center gap-3 rounded-card px-4 py-3 outline-offset-2 hover:bg-background focus-visible:bg-background motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out ${
          selected ? "bg-background" : ""
        }`.trim()}
      >
        <EventArt
          poster={assignPoster(row.slug)}
          title={row.title}
          imageUrl={row.imageUrl}
          imageFocus={row.imageFocus}
          sizes="44px"
          className="size-11 shrink-0 overflow-hidden rounded-control"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={`body-s min-w-0 truncate ${unread ? "font-semibold" : ""}`.trim()}>
            {unread && <span className="sr-only">Unread: </span>}
            {row.title}
          </span>
          <span className={`label-tag truncate ${unread ? "text-foreground" : "text-muted"}`}>{line}</span>
        </span>
        {unread && <span aria-hidden="true" data-unread-dot="" className="size-2 shrink-0 rounded-full bg-signal" />}
      </Link>
    </li>
  );
}
