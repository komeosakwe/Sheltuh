"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import EventArt from "@/components/EventArt";
import InlineReauth from "@/components/auth/InlineReauth";
import Toggle from "@/components/dashboard/ui/Toggle";
import SessionExpiredNotice from "@/components/messages/SessionExpiredNotice";
import { COMPOSER_BAR_CLASS, THREAD_ACTION_CLASS, THREAD_HEADER_CLASS, THREAD_MESSAGES_CLASS, THREAD_STATE_CLASS, isSessionExpired, scrollThreadToEnd, threadNearEnd } from "@/components/messages/shared";
import { Button, buttonClass } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import type { OptInResult } from "@/components/whos-going/useOptInFields";
import { ApiError, type GetToken } from "@/lib/api/client";
import {
  deleteEventChatMessage,
  getEventChat,
  getEventChatMessages,
  hideEventChatMessage,
  joinEventChat,
  leaveEventChat,
  markEventChatRead,
  muteEventChatMember,
  reportEventChatMessage,
  sendEventChatMessage,
  setEventChatSettings,
  unhideEventChatMessage,
} from "@/lib/api/event-chat";
import { getEventAlbum, setEventAlbumSettings } from "@/lib/api/event-album";
import { blockMember } from "@/lib/api/messages";
import { getMyProfile, saveMyProfile } from "@/lib/api/profiles";
import { getPublicEventBySlug } from "@/lib/api/public-events";
import type { EventChatMessage, EventChatState, EventPhoto, ReportReason } from "@/lib/api/types";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { endSentence } from "@/lib/display-name";
import { ArrivalAnnouncer, CHAT_FEED_WORDS, ChatFeed, EMPTY_CHAT_FEED_SNAPSHOT, type ChatFailure, type ChatFeedSnapshot } from "@/lib/event-chat-feed";
import { EVENT_CHAT_MAX_MUTE_MINUTES } from "@/lib/event-chat-rules";
import {
  buildChatRows,
  closedReason,
  closedText,
  eventWhen,
  membersText,
  minutesUntil,
  newMessagesButtonLabel,
  type ChatEventInfo,
  type ClosedReason,
  type PendingMessage,
} from "@/lib/event-chat-view";
import { formatEventTime } from "@/lib/format";
import { assignPoster } from "@/lib/live/assign-poster";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import { albumShown } from "@/components/event-album/album-words";
import { ChevronDownIcon, CopyIcon, BlockIcon, EyeIcon, FlagIcon, HideIcon, MoreIcon, PhotosIcon, RecentIcon, RetryIcon, TrashIcon } from "./ChatIcons";
import ChatComposer from "./ChatComposer";
import ChatMenu, { type ChatMenuItem } from "./ChatMenu";
import ChatMessageList, { type ChatListHandlers } from "./ChatMessageList";
import ChatSkeleton from "./ChatSkeleton";
import ChatSteps, { SESSION_ENDED, type ChatStep, type ChatStepHandlers, type StepResult, type TimeoutChoice } from "./ChatSteps";
import ConfirmEmailAction from "./ConfirmEmailAction";
import EventRail, { RAIL_PHOTOS } from "./EventRail";
import JoinDialog, { type JoinIdentity } from "./JoinDialog";
import { SESSION_ACTION, goneFor, goneWords, joinFailure, loadFailure, refusedReason, type Gone } from "./chat-outcomes";
import { browserOffline, classifyChatError } from "./feed-errors";
import { CHAT_TEXT_BUTTON_CLASS, errorCode, eventAlbumHref, eventChatHref } from "./shared";

const CHANGE_ERROR = "Couldn’t change that. Try again.";
const FAST = "You’re sending fast. Wait a minute, then try again.";
/** The chat's state (on or off, read-only, timed out) is read again this often while it's on screen. */
const STATE_REFRESH_MS = 60_000;

type View =
  | { status: "loading" }
  | { status: "error"; message: string }
  /** The session ran out before the chat could be read: sign in again right here. */
  | { status: "session" }
  | { status: "gone"; reason: Gone; state?: EventChatState }
  /** Not in it, and can join (the join sheet). */
  | { status: "outside"; state: EventChatState }
  | { status: "ready"; state: EventChatState };

type Focus =
  | "heading"
  | "composer"
  /** The closed bar, after a refused send. */
  | "closed"
  /** The expired-session notice over the composer. */
  | "session"
  /** The Join chat button, after the join sheet is closed. */
  | "join"
  | { element: HTMLElement }
  | { messageId: string }
  /** `more`: its More button if it has one; `retry`: its Try again. Else the message itself. */
  | { pendingId: string; more?: boolean; retry?: boolean };

type EventInfo = ChatEventInfo & { organiserName: string; organiserLogoUrl?: string };

function eventInfoFrom(event: Awaited<ReturnType<typeof getPublicEventBySlug>>): EventInfo {
  return {
    eventId: event.eventId,
    slug: event.slug,
    title: event.title,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timeZone: event.timeZone ?? PLATFORM_TIME_ZONE,
    venueName: event.venueName,
    suburb: event.suburb,
    imageUrl: event.imageUrl,
    imageFocus: event.imageFocus,
    organiserName: event.organiserName,
    organiserLogoUrl: event.organiserLogoThumbUrl,
  };
}

/** What the feed's owner hears about (lib/event-chat-feed.ts ChatFeedOptions), set afresh each render. */
interface FeedEvents {
  announce: (text: string) => void;
  alert: (text: string) => void;
  onArrived: (added: EventChatMessage[]) => void;
  onSent: (message: EventChatMessage, pending: PendingMessage) => void;
  onSendRefused: (failure: Extract<ChatFailure, { kind: "forbidden" | "conflict" }>, pending: PendingMessage) => void;
  onSendFailed: (pending: PendingMessage) => void;
  onGone: () => void;
  onSessionExpired: () => void;
}

const noFeed = () => () => undefined;
const noSnapshot = (): ChatFeedSnapshot => EMPTY_CHAT_FEED_SNAPSHOT;

/**
 * One event's group chat (docs/design/event-chat.md; the API is lib/api/event-chat.ts, "Event chat" in
 * docs/architecture.md). Loads the chat's state, then, for a member, the shared feed (lib/event-chat-feed.ts): the
 * newest messages, polled for newer ones at its pace while the tab is visible (lib/use-visible-interval.ts), with
 * removals, reloads (`reload: true`, `since_out_of_range`), optimistic sends with a clientId each retry reuses, a busy
 * room's wait, offline and expired-session queues. Someone who can join gets the join sheet; anyone else the reason,
 * never a broken screen. A 404 mid-poll reads the state again (they've left, or their ticket has gone).
 *
 * New messages from others are announced in the page's one polite region at most once every 10 s, names only, and
 * only while the reader is at the end; scrolled up, a "New messages" button says so instead. The live regions are
 * rendered once, outside the view switch, so they're never remounted mid-announcement.
 */
export default function EventChat({ eventId, slug, getToken }: { eventId: string; slug?: string; getToken: GetToken }) {
  const [attempt, setAttempt] = useState(0);
  /** After leaving, the join sheet isn't opened again by itself. */
  const autoJoin = useRef(true);
  const [result, setResult] = useState<{ attempt: number; view: View } | null>(null);
  const view: View = result?.attempt === attempt ? result.view : { status: "loading" };
  const [event, setEvent] = useState<EventInfo | null>(null);
  const timeZone = event?.timeZone ?? PLATFORM_TIME_ZONE;
  const title = event?.title ?? "Event chat";
  const returnTo = eventChatHref(eventId, slug);
  const { owner } = useAccountOwner();

  const [feed, setFeed] = useState<ChatFeed | null>(null);
  const snap = useSyncExternalStore(feed?.subscribe ?? noFeed, feed?.getSnapshot ?? noSnapshot, noSnapshot);

  const [draft, setDraft] = useState("");
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(new Set());
  const [newCount, setNewCount] = useState(0);
  const [, tickBusy] = useReducer((n: number) => n + 1, 0);
  const [, render] = useReducer((n: number) => n + 1, 0);
  const [localClosed, setLocalClosed] = useState<ClosedReason | null>(null);
  const [earlierBusy, setEarlierBusy] = useState(false);
  const [earlierError, setEarlierError] = useState<string | null>(null);
  const [step, setStep] = useState<ChatStep | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<{ message: string; confirmEmail?: boolean } | null>(null);
  const [identity, setIdentity] = useState<JoinIdentity>({ kind: "unknown" });
  const [settingBusy, setSettingBusy] = useState(false);
  const [settingError, setSettingError] = useState<string | null>(null);
  /** Messages the host learned Sheltüh hid (unhiding said `hidden_by_sheltuh`). */
  const [sheltuhHidden, setSheltuhHidden] = useState<ReadonlySet<string>>(new Set());
  // Keyed, so the same words twice in a row are said twice.
  const [announcement, setAnnouncementState] = useState({ text: "", n: 0 });
  const [alert, setAlertState] = useState({ text: "", n: 0 });
  const announce = useCallback((text: string) => setAnnouncementState((c) => ({ text, n: c.n + 1 })), []);
  const sayAlert = useCallback((text: string) => setAlertState((c) => ({ text, n: c.n + 1 })), []);

  const feedRef = useRef<ChatFeed | null>(null);
  /** Bumped by a reload, join or leave: an answer to something started before it is dropped. */
  const generationRef = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const closedRef = useRef<HTMLParagraphElement>(null);
  const sessionRef = useRef<HTMLDivElement>(null);
  const joinButtonRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  const pendingScroll = useRef<"initial" | "new" | "force" | null>(null);
  const listHeight = useRef(0);
  /** The first message that arrived while the reader was scrolled up (the button scrolls to it). */
  const firstNewId = useRef<string | null>(null);
  /** Unsent messages retried with their own Try again: focus goes to the composer once sent. */
  const retriedInline = useRef(new Set<string>());
  const lastMarked = useRef(0);
  /** Where focus goes when the step sheet closes: the message's More, or the button that opened it. */
  const stepOrigin = useRef<{ messageId: string } | { opener: HTMLElement | null } | null>(null);
  const announcer = useRef<ArrivalAnnouncer | null>(null);
  const refreshing = useRef<Promise<EventChatState | null> | null>(null);
  const events = useRef<FeedEvents | null>(null);

  useLayoutEffect(() => {
    feedRef.current = feed;
  });

  useEffect(() => {
    if (event) document.title = `${event.title} chat — Messages — Sheltüh`;
  }, [event]);

  useEffect(() => {
    const said = new ArrivalAnnouncer(announce);
    announcer.current = said;
    return () => said.dispose();
  }, [announce]);

  // A feed is stopped once it's replaced (join, leave, reload) or the chat goes.
  useEffect(() => () => feed?.dispose(), [feed]);

  const setReady = useCallback(
    (state: EventChatState) =>
      setResult((current) => (current && current.attempt === attempt && current.view.status === "ready" ? { attempt, view: { status: "ready", state } } : current)),
    [attempt],
  );

  const show = useCallback(
    (next: View) => {
      generationRef.current += 1;
      if (next.status !== "ready") setFeed(null);
      setResult({ attempt, view: next });
    },
    [attempt],
  );

  const markRead = useCallback(
    (seq: number | undefined) => {
      if (seq === undefined || seq <= lastMarked.current || document.visibilityState !== "visible") return;
      lastMarked.current = seq;
      // Not shown when it fails: nothing to do about it, and the next read tries again.
      markEventChatRead(eventId, seq, getToken).catch(() => {
        lastMarked.current = 0;
      });
    },
    [eventId, getToken],
  );

  const nearEnd = useCallback(() => threadNearEnd(sectionRef.current, endRef.current), []);

  /** A member's feed, its first page loaded. */
  const openFeed = useCallback(async (): Promise<ChatFeed> => {
    const next = new ChatFeed({
      api: {
        getMessages: (page) => getEventChatMessages(eventId, getToken, page),
        send: (input) => sendEventChatMessage(eventId, input, getToken),
      },
      classify: classifyChatError,
      newId: () => crypto.randomUUID(),
      isOnline: () => !browserOffline(),
      announce: (text) => events.current?.announce(text),
      alert: (text) => events.current?.alert(text),
      onArrived: (added) => events.current?.onArrived(added),
      onSent: (message, pending) => events.current?.onSent(message, pending),
      onSendRefused: (failure, pending) => events.current?.onSendRefused(failure, pending),
      onSendFailed: (pending) => events.current?.onSendFailed(pending),
      onGone: () => events.current?.onGone(),
      onSessionExpired: () => events.current?.onSessionExpired(),
    });
    try {
      await next.load();
    } catch (err) {
      next.dispose();
      throw err;
    }
    return next;
  }, [eventId, getToken]);

  const viewFor = useCallback(
    async (state: EventChatState): Promise<{ view: View; feed?: ChatFeed }> => {
      const gone = goneFor(state);
      if (gone) return { view: { status: "gone", reason: gone, state } };
      if (!state.me.member) return { view: { status: "outside", state } };
      return { view: { status: "ready", state }, feed: await openFeed() };
    },
    [openFeed],
  );

  // First load (and Try again, join, leave).
  useEffect(() => {
    let cancelled = false;
    generationRef.current += 1;
    const eventRead = slug
      ? getPublicEventBySlug(slug).then(
          (e) => (e.eventId === eventId ? eventInfoFrom(e) : null),
          // The chat works without it: the header says "Event chat" instead.
          () => null,
        )
      : Promise.resolve(null);
    Promise.all([getEventChat(eventId, getToken).then(viewFor), eventRead]).then(
      ([next, info]) => {
        if (cancelled) {
          next.feed?.dispose();
          return;
        }
        setEvent(info);
        setFeed(next.feed ?? null);
        setResult({ attempt, view: next.view });
        if (next.view.status === "ready") {
          pendingScroll.current = "initial";
          const page = next.feed?.getSnapshot();
          markRead(page?.messages.at(-1)?.seq ?? page?.nextAfter);
        }
        if (next.view.status === "outside" && autoJoin.current) setJoinOpen(true);
        else if (pendingFocus.current === null) pendingFocus.current = "heading";
      },
      (err: unknown) => {
        if (cancelled) return;
        setFeed(null);
        setResult({ attempt, view: loadFailure(err) });
        if (pendingFocus.current === null) pendingFocus.current = "heading";
      },
    );
    return () => {
      cancelled = true;
    };
  }, [eventId, slug, getToken, attempt, viewFor, markRead]);

  // Who they'll show as, for the join sheet.
  const outsideState = view.status === "outside" ? view.state : null;
  useEffect(() => {
    if (!outsideState) return;
    let cancelled = false;
    if (outsideState.me.isHost) {
      queueMicrotask(() => {
        if (!cancelled) setIdentity(event ? { kind: "host", displayName: event.organiserName } : { kind: "unknown" });
      });
      return () => {
        cancelled = true;
      };
    }
    getMyProfile(getToken).then(
      (profile) => {
        if (!cancelled) setIdentity({ kind: "profile", displayName: profile.displayName });
      },
      (err: unknown) => {
        if (!cancelled) setIdentity(err instanceof ApiError && err.status === 404 ? { kind: "none" } : { kind: "unknown" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [outsideState, getToken, event]);

  // Focus and scroll once the render that needs them has committed.
  useEffect(() => {
    const focus = pendingFocus.current;
    if (focus) {
      let target: HTMLElement | null = null;
      if (focus === "heading") target = headingRef.current;
      else if (focus === "composer") target = composerRef.current ?? headingRef.current;
      else if (focus === "closed") target = closedRef.current ?? composerRef.current;
      else if (focus === "session") target = sessionRef.current;
      else if (focus === "join") target = joinButtonRef.current;
      else if ("element" in focus) target = focus.element.isConnected ? focus.element : headingRef.current;
      else if ("messageId" in focus) {
        const item = listRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(focus.messageId)}"]`) ?? null;
        target = item?.querySelector<HTMLElement>("[data-message-more]") ?? item;
      } else {
        const item = listRef.current?.querySelector<HTMLElement>(`[data-pending-id="${CSS.escape(focus.pendingId)}"]`) ?? null;
        const inner = focus.retry ? "[data-pending-retry]" : focus.more ? "[data-message-more]" : null;
        target = (inner ? item?.querySelector<HTMLElement>(inner) : null) ?? item;
      }
      if (target) {
        pendingFocus.current = null;
        target.focus({ preventScroll: focus === "heading" });
      }
    }
    const scroll = pendingScroll.current;
    const height = listRef.current?.getBoundingClientRect().height ?? 0;
    const previousHeight = listHeight.current;
    listHeight.current = height;
    if (scroll && endRef.current) {
      pendingScroll.current = null;
      scrollThreadToEnd(sectionRef.current, endRef.current, {
        force: scroll !== "new",
        instant: scroll === "initial",
        addedHeight: scroll === "new" ? Math.max(0, height - previousHeight) : 0,
      });
    }
  });

  /** The chat went away for them, and its state can't be read either. */
  const lose = useCallback(() => {
    show({ status: "gone", reason: "unavailable" });
    pendingFocus.current = "heading";
  }, [show]);

  // The state (on, off, read-only, timed out, still in it) changes underneath: read it again now and then, and
  // whenever a read or send says they're not in it any more (404). One read at a time.
  const refreshState = useCallback((): Promise<EventChatState | null> => {
    if (refreshing.current) return refreshing.current;
    const generation = generationRef.current;
    const run = (async () => {
      try {
        const state = await getEventChat(eventId, getToken);
        if (generationRef.current !== generation) return null;
        if (!state.me.member || state.phase === "deleted") {
          const gone = goneFor(state);
          show(gone ? { status: "gone", reason: gone, state } : { status: "outside", state });
          pendingFocus.current = "heading";
          return state;
        }
        setLocalClosed((local) => (local?.kind === "muted" && !state.me.mutedUntil ? null : local));
        setReady(state);
        return state;
      } catch (err) {
        if (generationRef.current !== generation) return null;
        if (err instanceof ApiError && err.status === 404) lose();
        // Otherwise the poll says when Sheltüh can't be reached; the state is read again next time.
        return null;
      } finally {
        refreshing.current = null;
      }
    })();
    refreshing.current = run;
    return run;
  }, [eventId, getToken, show, setReady, lose]);

  const ready = view.status === "ready";
  useVisibleInterval(() => feed?.poll(), snap.pollDelay, { enabled: ready && feed !== null && !snap.sessionExpired });
  useVisibleInterval(refreshState, STATE_REFRESH_MS, { enabled: ready });

  // The rail's photo strip: the newest six, read once while the rail is on screen and the album is open to them (and
  // has photos). The album API has no page size, so this is its newest page (60), cut to six.
  const [strip, setStrip] = useState<EventPhoto[] | null>(null);
  const [railShown, setRailShown] = useState(false);
  const stripWanted =
    railShown && view.status === "ready" && albumShown(view.state.album) && (view.state.album.enabled || view.state.me.isHost) && (view.state.album.photoCount ?? 0) > 0;
  useEffect(() => {
    if (!stripWanted || strip !== null) return;
    let cancelled = false;
    getEventAlbum(eventId, getToken).then(
      (page) => {
        if (!cancelled) setStrip(page.items.slice(0, RAIL_PHOTOS));
      },
      // Not shown when it fails: "See all photos" still leads to the album, which says what's wrong.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [stripWanted, strip, eventId, getToken]);

  // Online and offline.
  useEffect(() => {
    const sync = () => {
      const online = !browserOffline();
      feedRef.current?.setOnline(online);
      if (online) void feedRef.current?.poll();
    };
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  // A busy room's countdown (the feed sends the waiting messages when it's over).
  useEffect(() => {
    if (snap.busyUntil === null) return;
    const timer = setInterval(tickBusy, 1000);
    return () => clearInterval(timer);
  }, [snap.busyUntil]);

  // A timeout ends: the composer comes back without a reload.
  const mutedNow = view.status === "ready" ? closedReason(view.state, { now: new Date(), eventEndsAt: event?.endsAt, local: localClosed }) : null;
  const muteEnds = mutedNow?.kind === "muted" ? mutedNow.until : null;
  useEffect(() => {
    if (!muteEnds) return;
    const timer = setTimeout(
      () => {
        setLocalClosed(null);
        void refreshState();
      },
      Math.max(0, Date.parse(muteEnds) - Date.now()) + 1000,
    );
    return () => clearTimeout(timer);
  }, [muteEnds, refreshState]);

  // Reaching the end clears the New messages button.
  useEffect(() => {
    if (newCount === 0) return;
    const section = sectionRef.current;
    const check = () => {
      if (!nearEnd()) return;
      setNewCount(0);
      firstNewId.current = null;
      markRead(feedRef.current?.getSnapshot().messages.at(-1)?.seq);
    };
    section?.addEventListener("scroll", check, { passive: true });
    window.addEventListener("scroll", check, { passive: true });
    return () => {
      section?.removeEventListener("scroll", check);
      window.removeEventListener("scroll", check);
    };
  }, [newCount, nearEnd, markRead]);

  /** After a refused send: the closed bar takes focus and says why. */
  function refusedSend(reason: ClosedReason | null) {
    if (!reason) {
      sayAlert(CHAT_FEED_WORDS.notSent);
      return;
    }
    pendingFocus.current = "closed";
    sayAlert(`${CHAT_FEED_WORDS.notSent} ${closedText(reason, new Date(), timeZone)}`);
    render();
  }

  useLayoutEffect(() => {
    events.current = {
      announce,
      alert: sayAlert,
      onArrived(added) {
        if (added.length === 0) return;
        const incoming = added.filter((m) => !m.fromYou);
        if (nearEnd()) {
          setNewIds(new Set(added.map((m) => m.messageId)));
          pendingScroll.current = "new";
          announcer.current?.queue(incoming.map((m) => m.sender));
          markRead(added.at(-1)?.seq);
        } else if (incoming.length > 0) {
          firstNewId.current ??= incoming[0].messageId;
          setNewCount((n) => n + incoming.length);
        }
      },
      onSent(message, pending) {
        pendingScroll.current = "force";
        markRead(message.seq);
        setLocalClosed((local) => (local?.kind === "unverified" ? null : local));
        if (retriedInline.current.delete(pending.clientId)) pendingFocus.current = "composer";
      },
      onSendFailed(pending) {
        if (retriedInline.current.delete(pending.clientId)) pendingFocus.current = { pendingId: pending.clientId, retry: true };
      },
      onSendRefused(failure, pending) {
        retriedInline.current.delete(pending.clientId);
        if (failure.kind === "forbidden") {
          const reason = refusedReason(failure, event?.endsAt);
          setLocalClosed(reason);
          refusedSend(reason);
          return;
        }
        // 409: posting closed, or the chat switched off: the state says which.
        void refreshState().then((state) => {
          if (!state || !state.me.member) return;
          refusedSend(closedReason(state, { now: new Date(), eventEndsAt: event?.endsAt }));
        });
      },
      onGone() {
        void refreshState();
      },
      onSessionExpired() {
        // Focus moves to the notice only when they were writing (a send); a poll's 401 just says so.
        if (document.activeElement === composerRef.current) pendingFocus.current = "session";
        else sayAlert("Your session has expired. Sign in again to keep chatting.");
      },
    };
  });

  function send(body: string) {
    if (!feed) return;
    feed.send(body);
    setDraft("");
    pendingScroll.current = "force";
  }

  async function loadEarlier() {
    if (!feed || earlierBusy) return;
    setEarlierBusy(true);
    setEarlierError(null);
    try {
      const page = await feed.loadEarlier();
      if (!page) return;
      announce(page.added.length === 0 ? "No earlier messages." : `${page.added.length} earlier ${page.added.length === 1 ? "message" : "messages"} loaded.`);
      if (page.added[0]) pendingFocus.current = { messageId: page.added[0].messageId };
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) void refreshState();
      else setEarlierError(isSessionExpired(err) ? SESSION_ACTION : "Couldn’t load earlier messages.");
    } finally {
      setEarlierBusy(false);
    }
  }

  // Joining.
  async function join(): Promise<string | null> {
    setJoinBusy(true);
    setJoinError(null);
    try {
      const state = await joinEventChat(eventId, getToken);
      generationRef.current += 1;
      const next = await viewFor(state);
      setFeed(next.feed ?? null);
      setResult({ attempt, view: next.view });
      setJoinOpen(false);
      if (next.view.status === "ready") {
        pendingScroll.current = "initial";
        pendingFocus.current = "heading";
        announce("You’ve joined the chat.");
      }
      return null;
    } catch (err) {
      const failure = joinFailure(err);
      if (failure === null) {
        // Not there any more (404, or no ticket): the sheet closes and the screen says so.
        setJoinOpen(false);
        lose();
        return null;
      }
      setJoinError(failure);
      return failure.message;
    } finally {
      setJoinBusy(false);
    }
  }

  async function createAndJoin(displayName: string): Promise<OptInResult> {
    try {
      await saveMyProfile({ displayName, adultConfirmed: true }, getToken);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && err.fieldErrors) return { fieldErrors: err.fieldErrors };
      if (isSessionExpired(err)) return { message: SESSION_ACTION };
      return { message: err instanceof ApiError && err.status < 500 && err.status > 0 ? err.message : "Couldn’t save your name. Try again." };
    }
    setIdentity({ kind: "profile", displayName });
    const failed = await join();
    return failed ? { message: failed } : null;
  }

  // The step sheet's actions.
  function closeStep() {
    const origin = stepOrigin.current;
    stepOrigin.current = null;
    setStep(null);
    if (!origin) return;
    if ("opener" in origin) {
      pendingFocus.current = origin.opener ? { element: origin.opener } : "heading";
      return;
    }
    const exists = feedRef.current?.getSnapshot().messages.some((m) => m.messageId === origin.messageId);
    pendingFocus.current = exists ? { messageId: origin.messageId } : nextFocusAfter(origin.messageId);
  }

  /** The message after a removed one, else the composer. */
  function nextFocusAfter(messageId: string): Focus {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? []);
    const index = items.findIndex((li) => li.dataset.messageId === messageId);
    const next = items.slice(index + 1).find((li) => li.dataset.messageId !== messageId)?.dataset.messageId;
    return next ? { messageId: next } : "composer";
  }

  function openStep(next: ChatStep, origin: { messageId: string } | { opener: HTMLElement | null }) {
    stepOrigin.current = origin;
    setStep(next);
  }

  /** An action's failure, in the sheet's words. */
  function actionError(err: unknown, fallback: string): string {
    return isSessionExpired(err) ? SESSION_ACTION : fallback;
  }

  const stepHandlers: ChatStepHandlers = {
    go: (next) => (next ? setStep(next) : closeStep()),
    async onDelete(message) {
      try {
        await deleteEventChatMessage(eventId, message.messageId, getToken);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) return actionError(err, "Couldn’t delete it. Try again.");
      }
      const focus = nextFocusAfter(message.messageId);
      feed?.remove((m) => m.messageId === message.messageId);
      stepOrigin.current = null;
      setStep(null);
      pendingFocus.current = focus;
      announce("Message deleted.");
      return null;
    },
    async onBlock(message) {
      const who = message.sender;
      try {
        await blockMember({ chatMemberId: who.chatMemberId }, getToken);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          closeStep();
          return null;
        }
        if (err instanceof ApiError && err.status === 429) {
          return "You’ve blocked a lot of people today. Contact support@sheltuh.com.au if you need help.";
        }
        return actionError(err, "Couldn’t block. Try again.");
      }
      const focus = nextFocusAfter(message.messageId);
      feed?.remove((m) => !m.fromYou && m.sender.chatMemberId === who.chatMemberId);
      stepOrigin.current = null;
      setStep(null);
      pendingFocus.current = focus;
      announce(`${who.displayName} blocked.`);
      return null;
    },
    async onReport(message, reason: ReportReason, details) {
      try {
        await reportEventChatMessage({ chatMessageId: message.messageId, reason, details }, getToken);
      } catch (err) {
        if (isSessionExpired(err)) return SESSION_ENDED;
        if (err instanceof ApiError && err.status === 429) return "You’ve sent a lot of reports today. Try again tomorrow.";
        if (err instanceof ApiError && err.status === 400 && err.fieldErrors?.reason) return "Choose a reason.";
        if (err instanceof ApiError && err.status === 400 && err.fieldErrors?.details) return err.fieldErrors.details;
        return "Couldn’t send the report. Try again.";
      }
      setStep({ kind: "reported", message });
      return null;
    },
    async onTimeout(message, choice: TimeoutChoice) {
      const untilEnd = event ? minutesUntil(event.endsAt, new Date()) : null;
      const minutes = choice === "10m" ? 10 : choice === "1h" ? 60 : Math.min(untilEnd ?? 60, EVENT_CHAT_MAX_MUTE_MINUTES);
      try {
        const result = await muteEventChatMember(eventId, message.sender.chatMemberId, { minutes }, getToken);
        const until = result.mutedUntil ?? new Date(Date.now() + minutes * 60_000).toISOString();
        closeStep();
        announce(`${message.sender.displayName} is timed out until ${formatEventTime(until, timeZone)}.`);
        return null;
      } catch (err) {
        if (err instanceof ApiError && err.status === 429) return "You’ve made a lot of changes. Try again later.";
        return actionError(err, CHANGE_ERROR);
      }
    },
    async onLeave() {
      try {
        await leaveEventChat(eventId, getToken);
      } catch (err) {
        return actionError(err, "Couldn’t leave the chat. Try again.");
      }
      stepOrigin.current = null;
      setStep(null);
      autoJoin.current = false;
      pendingFocus.current = "heading";
      setFeed(null);
      setAttempt((n) => n + 1);
      announce("You’ve left the chat.");
      return null;
    },
    async onSetEnabled(enabled) {
      return setEnabled(enabled);
    },
    async onSetAlbumEnabled(enabled) {
      try {
        const settings = await setEventAlbumSettings(eventId, enabled, getToken);
        if (view.status === "ready" && view.state.album) {
          setReady({ ...view.state, album: { ...view.state.album, enabled: settings.enabled, locked: settings.locked } });
        }
        announce(settings.enabled ? "Photos are on." : "Photos are off.");
        return null;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && errorCode(err) === "chat_locked") return "This chat is paused by Sheltüh.";
        if (err instanceof ApiError && err.status === 429) return "You’ve made a lot of changes. Try again later.";
        return actionError(err, CHANGE_ERROR);
      }
    },
  };

  async function setEnabled(enabled: boolean): Promise<StepResult> {
    try {
      const settings = await setEventChatSettings(eventId, enabled, getToken);
      if (view.status === "ready") setReady({ ...view.state, enabled: settings.enabled, locked: settings.locked });
      else setAttempt((n) => n + 1);
      announce(settings.enabled ? "Chat is on." : "Chat is off.");
      return null;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && errorCode(err) === "chat_locked") return "This chat is paused by Sheltüh.";
      return actionError(err, CHANGE_ERROR);
    }
  }

  async function hide(message: EventChatMessage) {
    try {
      const hidden = await hideEventChatMessage(eventId, message.messageId, {}, getToken);
      feed?.keepHidden(hidden);
      pendingFocus.current = { messageId: message.messageId };
      announce("Message hidden.");
    } catch (err) {
      sayAlert(err instanceof ApiError && err.status === 429 ? "You’ve made a lot of changes. Try again later." : actionError(err, CHANGE_ERROR));
    }
  }

  async function unhide(message: EventChatMessage) {
    try {
      const shown = await unhideEventChatMessage(eventId, message.messageId, {}, getToken);
      feed?.unhidden(shown);
      pendingFocus.current = { messageId: message.messageId };
      announce("Message unhidden.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (errorCode(err) === "hidden_by_sheltuh") setSheltuhHidden((ids) => new Set(ids).add(message.messageId));
        sayAlert(err.message);
      } else sayAlert(actionError(err, CHANGE_ERROR));
    }
  }

  async function copy(message: EventChatMessage) {
    try {
      await navigator.clipboard.writeText(message.body);
      announce("Copied.");
    } catch {
      sayAlert("Couldn’t copy it.");
    }
  }

  const state = view.status === "ready" || view.status === "outside" ? view.state : view.status === "gone" ? (view.state ?? null) : null;
  const isHost = state?.me.isHost ?? false;
  /** The album's way in (docs/design/event-chat.md §5.3): for members, while photos are on (the host always). */
  const albumSummary = view.status === "ready" && albumShown(view.state.album) ? view.state.album : null;
  const albumOpen = albumSummary !== null && (albumSummary.enabled || isHost);
  const albumHref = eventAlbumHref(eventId, slug);

  const icon = (Icon: typeof CopyIcon) => <Icon className="size-5 shrink-0" />;
  const listHandlers: ChatListHandlers = {
    menuFor(message) {
      const copyItem: ChatMenuItem = { key: "copy", label: "Copy text", icon: icon(CopyIcon), keepFocus: true, onSelect: () => void copy(message) };
      const report: ChatMenuItem = {
        key: "report",
        label: "Report message",
        icon: icon(FlagIcon),
        onSelect: () => openStep({ kind: "report", message }, { messageId: message.messageId }),
      };
      const block: ChatMenuItem = {
        key: "block",
        label: `Block ${message.sender.displayName}`,
        icon: icon(BlockIcon),
        onSelect: () => openStep({ kind: "block", message }, { messageId: message.messageId }),
      };
      const timeout: ChatMenuItem = {
        key: "timeout",
        label: `Time out ${message.sender.displayName}`,
        icon: icon(RecentIcon),
        onSelect: () => openStep({ kind: "timeout", message }, { messageId: message.messageId }),
      };
      if (message.fromYou) {
        return [
          copyItem,
          {
            key: "delete",
            label: "Delete message",
            icon: icon(TrashIcon),
            danger: true,
            onSelect: () => openStep({ kind: "delete", message }, { messageId: message.messageId }),
          },
        ];
      }
      if (isHost) {
        // The host moderates their own chat: Hide and Time out, never Block (it would hide nothing from them here).
        if (message.hidden) {
          return [{ key: "unhide", label: "Unhide message", icon: icon(EyeIcon), keepFocus: true, onSelect: () => void unhide(message) }, timeout];
        }
        return [copyItem, { key: "hide", label: "Hide message", icon: icon(HideIcon), keepFocus: true, onSelect: () => void hide(message) }, timeout, report];
      }
      return message.sender.isHost ? [copyItem, report] : [copyItem, report, block];
    },
    pendingMenuFor(p) {
      const items: ChatMenuItem[] = [];
      if (p.status === "failed") {
        items.push({
          key: "retry",
          label: "Try again",
          icon: icon(RetryIcon),
          keepFocus: true,
          onSelect: () => {
            pendingFocus.current = { pendingId: p.clientId, more: true };
            feed?.retry(p.clientId);
          },
        });
      }
      items.push({ key: "edit", label: "Edit", icon: icon(CopyIcon), onSelect: () => edit(p) });
      items.push({ key: "delete", label: "Delete message", icon: icon(TrashIcon), danger: true, onSelect: () => discard(p) });
      return items;
    },
    onRetry: (p) => {
      retriedInline.current.add(p.clientId);
      pendingFocus.current = { pendingId: p.clientId };
      feed?.retry(p.clientId);
    },
    onEdit: (p) => edit(p),
    onDiscard: (p) => discard(p),
    onUnhide: (m) => void unhide(m),
    hiddenBy: (m) => (feed?.hidHere(m.messageId) ? "you" : sheltuhHidden.has(m.messageId) ? "sheltuh" : null),
  };

  function edit(p: PendingMessage) {
    const body = feed?.take(p.clientId);
    if (body !== null && body !== undefined) setDraft(body);
    pendingFocus.current = "composer";
  }

  function discard(p: PendingMessage) {
    feed?.discard(p.clientId);
    pendingFocus.current = "composer";
  }

  const rows = useMemo(
    () => (feed && snap.loaded ? buildChatRows(snap.messages, snap.pending, { now: new Date(), timeZone, event }) : []),
    [feed, snap, timeZone, event],
  );

  const optionsItems: ChatMenuItem[] = [
    ...(isHost ? [{ key: "settings", label: "Chat settings", onSelect: (opener: HTMLButtonElement | null) => openStep({ kind: "settings" }, { opener }) }] : []),
    { key: "rules", label: "Community rules", onSelect: (opener: HTMLButtonElement | null) => openStep({ kind: "rules" }, { opener }) },
    ...(state?.me.member
      ? [{ key: "leave", label: "Leave chat", danger: true, onSelect: (opener: HTMLButtonElement | null) => openStep({ kind: "leave" }, { opener }) }]
      : []),
  ];

  const steps = (
    <ChatSteps
      step={step}
      onClose={closeStep}
      handlers={stepHandlers}
      canBlockAfterReport={(m) => !isHost && !m.sender.isHost && !m.fromYou}
      chatEnabled={state?.enabled ?? false}
      chatLocked={state?.locked ?? false}
      album={albumSummary ? { enabled: albumSummary.enabled, locked: albumSummary.locked } : undefined}
      endsLabel={event ? minutesUntil(event.endsAt, new Date()) !== null : false}
      owner={owner}
    />
  );

  const header = (
    <header className={THREAD_HEADER_CLASS}>
      <div className="flex items-center gap-3">
        {event && (
          <EventArt
            poster={assignPoster(event.slug)}
            title={event.title}
            imageUrl={event.imageUrl}
            imageFocus={event.imageFocus}
            sizes="48px"
            className="size-12 shrink-0 overflow-hidden rounded-control"
          />
        )}
        <div className="min-w-0 flex-1">
          <h1 ref={headingRef} tabIndex={-1} className="heading-h4 break-words outline-offset-2">
            {event ? (
              <Link href={`/events/${event.slug}`} className="hover:underline hover:underline-offset-4">
                {event.title}
              </Link>
            ) : (
              title
            )}
          </h1>
          <p className="font-mono text-sm leading-5 text-muted">
            {[
              state ? membersText(state.memberCount) : null,
              event ? eventWhen(event) : null,
              state && (state.phase === "read_only" || Date.now() >= Date.parse(state.postingClosesAt)) ? "Read-only" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {albumOpen && (
          // Under 448 (a phone's panel) the icon alone, so the event's title keeps the room; the word from there.
          <Link
            href={albumHref}
            className={buttonClass("outline", "sm", `${THREAD_ACTION_CLASS} shrink-0 gap-2 @2xl:hidden @max-md:w-11 @max-md:px-0`)}
          >
            <PhotosIcon className="size-4" />
            <span className="@max-md:sr-only">Photos</span>
          </Link>
        )}
        <ChatMenu
          label="Chat options"
          items={optionsItems}
          buttonClassName={buttonClass("outline", "sm", `${THREAD_ACTION_CLASS} shrink-0 gap-2`)}
          buttonLabel="More chat options"
          buttonContent={
            <>
              <MoreIcon className="size-4" />
              More
            </>
          }
        />
      </div>
    </header>
  );

  let body: ReactNode;
  if (view.status === "loading") {
    body = (
      <div className={`${PANEL_CLASS} flex-col`}>
        <div aria-busy="true" className="flex min-h-0 flex-1 flex-col">
          <h1 className="sr-only">Event chat</h1>
          <p className="sr-only">Loading the chat</p>
          <ChatSkeleton />
        </div>
      </div>
    );
  } else if (view.status === "session") {
    body = (
      <div className={THREAD_STATE_CLASS}>
        <h1 ref={headingRef} tabIndex={-1} className="heading-h4 outline-offset-2">
          Your session has expired
        </h1>
        <p className="body-s max-w-md">Sign in again to see the chat.</p>
        <InlineReauth expectedAccount={owner} onSignedIn={() => setAttempt((n) => n + 1)} />
      </div>
    );
  } else if (view.status === "error") {
    body = (
      <div className={THREAD_STATE_CLASS}>
        <h1 ref={headingRef} tabIndex={-1} className="heading-h4 outline-offset-2">
          Couldn&rsquo;t load the chat
        </h1>
        <Notice tone="danger" role="alert">
          {view.message}
        </Notice>
        <Button variant="outline" size="sm" className={THREAD_ACTION_CLASS} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  } else if (view.status === "gone") {
    const words = goneWords(view.reason, view.state, timeZone);
    const hostCanTurnOn = view.reason === "off" && isHost;
    body = (
      <div className={THREAD_STATE_CLASS}>
        <div className="flex flex-col gap-3">
          <h1 ref={headingRef} tabIndex={-1} className="heading-h4 outline-offset-2">
            {words.title}
          </h1>
          <p className="body-s max-w-md text-muted">{words.line}</p>
        </div>
        {hostCanTurnOn && (
          <div className="flex flex-col gap-2">
            <div className="flex min-h-11 items-center gap-4">
              <span id="chat-gone-on" className="body-m font-semibold">
                Chat on
              </span>
              <Toggle
                checked={false}
                aria-labelledby="chat-gone-on"
                aria-busy={settingBusy || undefined}
                onCheckedChange={() => {
                  if (settingBusy) return;
                  setSettingBusy(true);
                  setSettingError(null);
                  void setEnabled(true).then((err) => {
                    setSettingBusy(false);
                    setSettingError(typeof err === "string" ? err : null);
                  });
                }}
              />
            </div>
            {settingError && (
              <p role="alert" className="body-s text-danger">
                {settingError}
              </p>
            )}
          </div>
        )}
        {event && (
          <Link href={`/events/${event.slug}`} className={`${CHAT_TEXT_BUTTON_CLASS} body-s`}>
            Back to the event
          </Link>
        )}
      </div>
    );
  } else if (view.status === "outside") {
    body = (
      <div className={PANEL_CLASS}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {header}
          <div className="flex flex-1 flex-col items-start justify-center gap-4 p-6">
            <p className="body-m">Join to talk with people going.</p>
            <Button ref={joinButtonRef} variant="signal" size="lg" onClick={() => setJoinOpen(true)} className="w-full sm:w-auto">
              Join chat
            </Button>
          </div>
        </div>
        <EventRail event={event} onRules={(opener) => openStep({ kind: "rules" }, { opener })} />
        <JoinDialog
          open={joinOpen}
          onClose={() => {
            if (!joinOpen) return;
            setJoinOpen(false);
            setJoinError(null);
            pendingFocus.current = "join";
          }}
          eventTitle={title}
          eventStartsAt={event?.startsAt}
          timeZone={timeZone}
          postingClosesAt={view.state.postingClosesAt}
          deletesAt={view.state.deletesAt}
          identity={identity.kind === "unknown" && view.state.me.joinBlocked === "no_profile" ? { kind: "none" } : identity}
          busy={joinBusy}
          error={joinError?.message ?? null}
          errorAction={joinError?.confirmEmail ? <ConfirmEmailAction returnTo={returnTo} /> : undefined}
          onJoin={() => void join()}
          onCreateAndJoin={createAndJoin}
        />
        {steps}
      </div>
    );
  } else {
    const closed = closedReason(view.state, { now: new Date(), eventEndsAt: event?.endsAt, local: localClosed });
    const busySeconds = snap.busyUntil !== null ? Math.max(0, Math.ceil((snap.busyUntil - Date.now()) / 1000)) : null;
    const notice =
      busySeconds !== null ? (
        <p className="body-s flex items-center gap-2 text-foreground">
          <RecentIcon className="size-4 shrink-0" />
          <span>
            Lots of messages right now. Try again in <span className="tabular-nums">{busySeconds}</span> s.
          </span>
        </p>
      ) : snap.sendingFast ? (
        <p className="body-s flex items-center gap-2 text-foreground">
          <RecentIcon className="size-4 shrink-0" />
          {FAST}
        </p>
      ) : null;
    const pollLine = snap.offline
      ? CHAT_FEED_WORDS.offline
      : snap.pollProblem === "rate_limited"
        ? CHAT_FEED_WORDS.rateLimited
        : snap.pollProblem === "unreachable"
          ? CHAT_FEED_WORDS.unreachable
          : null;

    body = (
      <div className={PANEL_CLASS}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {header}
          <section ref={sectionRef} data-chat-scroll="" aria-labelledby="chat-messages-title" className={THREAD_MESSAGES_CLASS}>
            <h2 id="chat-messages-title" className="sr-only">
              Messages
            </h2>
            {snap.hasEarlier && (
              <div className="flex flex-col items-center gap-3">
                {earlierError && <Notice tone="danger">{earlierError}</Notice>}
                <Button variant="outline" size="sm" className={THREAD_ACTION_CLASS} busy={earlierBusy} onClick={loadEarlier}>
                  {earlierBusy ? "Loading…" : "Load earlier messages"}
                </Button>
              </div>
            )}
            {rows.length === 0 ? (
              <div className="mt-16 flex flex-col items-center gap-4 text-center">
                <p aria-hidden="true" className="display-m">
                  BE THE FIRST TO SAY HI
                </p>
                <p className="sr-only">Be the first to say hi</p>
                <p className="body-s text-muted">Messages here are for people going to {endSentence(title)}</p>
              </div>
            ) : (
              <ChatMessageList
                rows={rows}
                eventTitle={title}
                timeZone={timeZone}
                hostLogoUrl={event?.organiserLogoUrl}
                listRef={listRef}
                newIds={newIds}
                handlers={listHandlers}
              />
            )}
            {pollLine && <p className="text-xs text-muted">{pollLine}</p>}
            {/* The end of the messages. Below 768 the page scrolls and the composer sticks over its foot: the margin keeps
                the newest message clear of it when it's scrolled into view. */}
            <div ref={endRef} className="scroll-mb-40" />
          </section>

          <div className={`${COMPOSER_BAR_CLASS} relative`}>
            {newCount > 0 && (
              <div className="absolute bottom-full left-0 flex w-full justify-center pb-2">
                <Button
                  variant="solid"
                  size="sm"
                  className="fade-in min-h-11 gap-2"
                  onClick={() => {
                    const id = firstNewId.current;
                    setNewCount(0);
                    firstNewId.current = null;
                    if (id) {
                      const item = listRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
                      item?.scrollIntoView({ block: "center" });
                      item?.focus({ preventScroll: true });
                    }
                    markRead(snap.messages.at(-1)?.seq);
                  }}
                >
                  {newMessagesButtonLabel(newCount)}
                  <ChevronDownIcon className="size-4" />
                </Button>
              </div>
            )}
            {snap.sessionExpired && (
              <div className="mb-3">
                <SessionExpiredNotice
                  what="message"
                  owner={owner}
                  noticeRef={sessionRef}
                  onSignedIn={() => {
                    feed?.signedIn();
                    void feed?.poll();
                    pendingFocus.current = "composer";
                    announce("Signed in again.");
                  }}
                />
              </div>
            )}
            {closed ? (
              <div className="flex min-h-11 flex-col justify-center gap-1">
                <p ref={closedRef} tabIndex={-1} className="body-s text-muted outline-offset-2">
                  {closedText(closed, new Date(), timeZone)}
                </p>
                {closed.kind === "unverified" && <ConfirmEmailAction returnTo={returnTo} />}
                {closed.kind === "read_only" && albumOpen && (
                  <Link href={albumHref} className={`${CHAT_TEXT_BUTTON_CLASS} body-s self-start`}>
                    Photos
                  </Link>
                )}
              </div>
            ) : (
              <ChatComposer
                eventTitle={title}
                value={draft}
                onChange={setDraft}
                onSend={send}
                onEmpty={() => announce("Write a message first.")}
                notice={notice}
                inputRef={composerRef}
              />
            )}
          </div>
        </div>
        <EventRail
          event={event}
          onRules={(opener) => openStep({ kind: "rules" }, { opener })}
          onLeave={(opener) => openStep({ kind: "leave" }, { opener })}
          onShown={setRailShown}
          photos={
            albumOpen && albumSummary
              ? { href: albumHref, count: albumSummary.photoCount, items: strip, tileHref: (photoId) => eventAlbumHref(eventId, slug, photoId) }
              : undefined
          }
        />
        {steps}
      </div>
    );
  }

  return (
    <>
      {body}
      {/* Once, outside the switch above: a view change never remounts them mid-announcement. */}
      <p role="status" className="sr-only">
        <span key={announcement.n}>{announcement.text}</span>
      </p>
      <p role="alert" className="sr-only">
        <span key={alert.n}>{alert.text}</span>
      </p>
    </>
  );
}

/**
 * The panel: a 1px edge, radius 16; from 768 a fixed height with the messages scrolling inside. A container, so the
 * event rail shows beside the messages only where the panel has room for both (EventRail): at 1440 that's with the
 * account sidebar folded away, as the spec's 1440 frame (a 936 panel) has no sidebar.
 */
const PANEL_CLASS =
  "@container flex min-w-0 flex-1 rounded-card border border-surface-border md:h-169 md:overflow-hidden lg:h-191";
