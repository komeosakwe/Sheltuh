"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import EventArt from "@/components/EventArt";
import { Button, buttonClass } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { COMPOSER_BAR_CLASS, THREAD_ACTION_CLASS, THREAD_HEADER_CLASS, THREAD_MESSAGES_CLASS, THREAD_STATE_CLASS, scrollThreadToEnd, threadNearEnd } from "@/components/messages/shared";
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
import { blockMember } from "@/lib/api/messages";
import { getMyProfile, saveMyProfile } from "@/lib/api/profiles";
import { getPublicEventBySlug } from "@/lib/api/public-events";
import type { EventChatMessage, EventChatMessagePage, EventChatState, ReportReason } from "@/lib/api/types";
import { EVENT_CHAT_MAX_MUTE_MINUTES, EVENT_MEDIA_KEEP_DAYS, eventChatPollInterval } from "@/lib/event-chat-rules";
import {
  ANNOUNCE_EVERY_MS,
  buildChatRows,
  chatDate,
  closedReason,
  closedText,
  eventWhen,
  membersText,
  minutesUntil,
  newMessagesAnnouncement,
  newMessagesButtonLabel,
  type ChatEventInfo,
  type ClosedReason,
  type PendingMessage,
} from "@/lib/event-chat-view";
import { formatEventTime } from "@/lib/format";
import { assignPoster } from "@/lib/live/assign-poster";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import { ChevronDownIcon, CopyIcon, BlockIcon, EyeIcon, FlagIcon, HideIcon, MoreIcon, RecentIcon, RetryIcon, TrashIcon } from "./ChatIcons";
import ChatComposer from "./ChatComposer";
import ChatMenu, { type ChatMenuItem } from "./ChatMenu";
import ChatMessageList, { type ChatListHandlers } from "./ChatMessageList";
import ChatSkeleton from "./ChatSkeleton";
import ChatSteps, { type ChatStep, type ChatStepHandlers, type StepResult, type TimeoutChoice } from "./ChatSteps";
import EventRail from "./EventRail";
import JoinDialog, { type JoinIdentity } from "./JoinDialog";
import { CHAT_TEXT_BUTTON_CLASS, errorCode } from "./shared";
import Toggle from "@/components/dashboard/ui/Toggle";

const CHANGE_ERROR = "Couldn’t change that. Try again.";
const POLL_ERROR = "Can’t reach Sheltüh. Trying again.";
const OFFLINE_LINE = "You’re offline. Messages send when you’re back.";
const BUSY_LOAD = "Lots of people are here right now. Try again in a minute.";
const FAST = "You’re sending fast. Wait a minute, then try again.";
/** Polling for newer messages follows at most this many pages in one go (50 each). */
const MAX_POLL_PAGES = 3;
/** The chat's state (on or off, read-only, timed out) is read again this often while it's on screen. */
const STATE_REFRESH_MS = 60_000;
/** A busy room's wait when the answer doesn't say (the API's Retry-After for `busy` is a minute). */
const BUSY_WAIT_S = 60;

interface ChatData {
  state: EventChatState;
  messages: EventChatMessage[];
  /** Older messages exist before the first one loaded. */
  hasEarlier: boolean;
  nextAfter?: number;
  serverTime: string;
}

type Gone = "unavailable" | "off" | "locked" | "deleted" | "not_open" | "suspended";

type View =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "gone"; reason: Gone; state?: EventChatState }
  /** Not in it, and can join (the join sheet). */
  | { status: "outside"; state: EventChatState }
  | { status: "ready"; data: ChatData };

type Focus = "heading" | "composer" | { messageId: string } | { pendingId: string };

function eventInfoFrom(event: Awaited<ReturnType<typeof getPublicEventBySlug>>): ChatEventInfo & { organiserName: string; organiserLogoUrl?: string } {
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

/** Not in the chat: why, from the state (or null when they can join, perhaps after making a profile). */
function goneFor(state: EventChatState): Gone | null {
  if (state.phase === "deleted") return "deleted";
  if (state.me.member || state.me.canJoin) return null;
  switch (state.me.joinBlocked) {
    case "no_profile":
      return null;
    case "chat_off":
      return state.locked ? "locked" : "off";
    case "not_open":
      return "not_open";
    case "ended":
      return "deleted";
    case "suspended":
      return "suspended";
    default:
      return "unavailable";
  }
}

function merge(existing: EventChatMessage[], incoming: EventChatMessage[]): { messages: EventChatMessage[]; added: EventChatMessage[] } {
  const byId = new Map(existing.map((m) => [m.messageId, m]));
  const added: EventChatMessage[] = [];
  for (const m of incoming) {
    if (!byId.has(m.messageId)) added.push(m);
    byId.set(m.messageId, m);
  }
  return { messages: [...byId.values()].sort((a, b) => a.seq - b.seq), added };
}

function retryAfterSeconds(err: ApiError): number {
  const value = err.body?.retryAfterSeconds;
  return typeof value === "number" && value > 0 ? value : BUSY_WAIT_S;
}

/**
 * One event's group chat (docs/design/event-chat.md; the API is lib/api/event-chat.ts, "Event chat" in
 * docs/architecture.md). Loads the chat's state, then, for a member, the newest messages, and polls for newer ones at
 * eventChatPollInterval's pace while the tab is visible (lib/use-visible-interval.ts), dropping what the poll says
 * was removed. Someone who can join gets the join sheet; anyone else the reason, never a broken screen.
 *
 * Sends are optimistic: the bubble shows at once ("Sending…"), each with a uuid `clientId` that a retry reuses, so a
 * message is never saved twice. A busy room waits out its minute and sends by itself; offline, sends wait for the
 * connection. New messages from others are announced in the page's one polite region at most once every 10 s, names
 * only, and only while the reader is at the end; scrolled up, a "New messages" button says so instead.
 *
 * Ordering: a reload, join or leave starts a new "generation"; a poll or send that began before it is dropped when
 * it lands.
 */
export default function EventChat({ eventId, slug, getToken }: { eventId: string; slug?: string; getToken: GetToken }) {
  const [attempt, setAttempt] = useState(0);
  /** After leaving, the join sheet isn't opened again by itself. */
  const autoJoin = useRef(true);
  const [result, setResult] = useState<{ attempt: number; view: View } | null>(null);
  const view: View = result?.attempt === attempt ? result.view : { status: "loading" };
  const data = view.status === "ready" ? view.data : null;
  const [event, setEvent] = useState<(ChatEventInfo & { organiserName: string; organiserLogoUrl?: string }) | null>(null);
  const timeZone = event?.timeZone ?? PLATFORM_TIME_ZONE;
  const title = event?.title ?? "Event chat";

  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [newIds, setNewIds] = useState<ReadonlySet<string>>(new Set());
  const [newCount, setNewCount] = useState(0);
  const [pollError, setPollError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [busyUntil, setBusyUntil] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [fast, setFast] = useState(false);
  const [localClosed, setLocalClosed] = useState<ClosedReason | null>(null);
  const [earlierBusy, setEarlierBusy] = useState(false);
  const [earlierError, setEarlierError] = useState<string | null>(null);
  const [step, setStep] = useState<ChatStep | null>(null);
  const [joinOpen, setJoinOpen] = useState(false);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<JoinIdentity>({ kind: "unknown" });
  const [settingBusy, setSettingBusy] = useState(false);
  const [settingError, setSettingError] = useState<string | null>(null);
  const [pollDelay, setPollDelay] = useState<number>(eventChatPollInterval(Number.POSITIVE_INFINITY));
  // Keyed, so the same words twice in a row are said twice.
  const [announcement, setAnnouncementState] = useState({ text: "", n: 0 });
  const [alert, setAlertState] = useState({ text: "", n: 0 });
  const announce = useCallback((text: string) => setAnnouncementState((c) => ({ text, n: c.n + 1 })), []);
  const sayAlert = useCallback((text: string) => setAlertState((c) => ({ text, n: c.n + 1 })), []);

  const dataRef = useRef<ChatData | null>(null);
  const pendingRef = useRef<PendingMessage[]>([]);
  const generationRef = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingFocus = useRef<Focus | null>(null);
  const pendingScroll = useRef<"initial" | "new" | "force" | null>(null);
  const listHeight = useRef(0);
  /** The first message that arrived while the reader was scrolled up (the button scrolls to it). */
  const firstNewId = useRef<string | null>(null);
  /** Messages this host hid here: a poll's removals list them too, but they stay on the host's screen. */
  const hiddenHere = useRef(new Set<string>());
  const lastMarked = useRef(0);
  const lastArrival = useRef(0);
  /** Where focus goes when the step sheet closes. */
  const stepOrigin = useRef<string | "options" | null>(null);
  // The throttled announcer.
  const lastAnnounced = useRef(Number.NEGATIVE_INFINITY);
  const queuedSenders = useRef<{ displayName: string; isHost: boolean }[]>([]);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    dataRef.current = data;
    pendingRef.current = pending;
  }, [data, pending]);

  useEffect(() => {
    if (event) document.title = `${event.title} chat — Messages — Sheltüh`;
  }, [event]);

  useEffect(
    () => () => {
      if (announceTimer.current) clearTimeout(announceTimer.current);
    },
    [],
  );

  const update = useCallback(
    (change: (d: ChatData) => ChatData) =>
      setResult((current) =>
        current && current.attempt === attempt && current.view.status === "ready"
          ? { attempt, view: { status: "ready", data: change(current.view.data) } }
          : current,
      ),
    [attempt],
  );

  const show = useCallback(
    (next: View) => {
      generationRef.current += 1;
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

  /** Says who sent what just arrived, at most once every 10 s (names only). */
  const queueAnnouncement = useCallback(
    (senders: { displayName: string; isHost: boolean }[]) => {
      if (senders.length === 0) return;
      queuedSenders.current.push(...senders);
      const flush = () => {
        announceTimer.current = null;
        const queued = queuedSenders.current;
        queuedSenders.current = [];
        if (queued.length === 0) return;
        lastAnnounced.current = Date.now();
        announce(newMessagesAnnouncement(queued));
      };
      const wait = lastAnnounced.current + ANNOUNCE_EVERY_MS - Date.now();
      if (wait <= 0) flush();
      else if (!announceTimer.current) announceTimer.current = setTimeout(flush, wait);
    },
    [announce],
  );

  const nearEnd = useCallback(() => threadNearEnd(sectionRef.current, endRef.current), []);

  /** A member's first page of messages, then the chat on screen. */
  const enter = useCallback(
    async (state: EventChatState): Promise<View> => {
      const page: EventChatMessagePage = await getEventChatMessages(eventId, getToken);
      lastArrival.current = page.items.length > 0 ? Date.parse(page.items[page.items.length - 1].sentAt) : 0;
      // As often as the chat is busy from the start: every 3 s when the last message is under a minute old.
      setPollDelay(eventChatPollInterval(Date.now() - lastArrival.current));
      return {
        status: "ready",
        data: { state, messages: page.items, hasEarlier: page.hasMore, nextAfter: page.nextAfter, serverTime: page.serverTime },
      };
    },
    [eventId, getToken],
  );

  const viewFor = useCallback(
    async (state: EventChatState): Promise<View> => {
      const gone = goneFor(state);
      if (gone) return { status: "gone", reason: gone, state };
      if (!state.me.member) return { status: "outside", state };
      return enter(state);
    },
    [enter],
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
        if (cancelled) return;
        setEvent(info);
        setResult({ attempt, view: next });
        if (next.status === "ready") {
          pendingScroll.current = "initial";
          markRead(next.data.messages.at(-1)?.seq ?? next.data.nextAfter);
          if (pendingFocus.current === null) pendingFocus.current = "heading";
        }
        if (next.status === "outside" && autoJoin.current) setJoinOpen(true);
      },
      (err: unknown) => {
        if (cancelled) return;
        setResult({ attempt, view: loadFailure(err) });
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
      else if ("messageId" in focus) {
        const item = listRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(focus.messageId)}"]`) ?? null;
        target = item?.querySelector<HTMLElement>("[data-message-more]") ?? item;
      } else target = listRef.current?.querySelector<HTMLElement>(`[data-pending-id="${CSS.escape(focus.pendingId)}"]`) ?? null;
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

  /** The chat went away for them (404 on a read). */
  const lose = useCallback(() => {
    show({ status: "gone", reason: "unavailable" });
    pendingFocus.current = "heading";
  }, [show]);

  const poll = useCallback(async () => {
    const current = dataRef.current;
    if (!current) return;
    const generation = generationRef.current;
    const fresh: EventChatMessage[] = [];
    const removed: string[] = [];
    let nextAfter = current.nextAfter;
    let serverTime = current.serverTime;
    try {
      for (let i = 0; i < MAX_POLL_PAGES; i++) {
        const page = await getEventChatMessages(eventId, getToken, { after: nextAfter, since: current.serverTime });
        fresh.push(...page.items);
        removed.push(...page.removedSince);
        nextAfter = page.nextAfter ?? nextAfter;
        serverTime = page.serverTime;
        if (!page.hasMore) break;
      }
    } catch (err) {
      if (generationRef.current !== generation) return;
      if (err instanceof ApiError && err.status === 404) lose();
      else if (err instanceof ApiError && err.status === 403 && errorCode(err) === "suspended") show({ status: "gone", reason: "suspended" });
      else {
        setPollError((was) => {
          if (!was) announce(POLL_ERROR);
          return POLL_ERROR;
        });
      }
      return;
    }
    if (generationRef.current !== generation) return;
    setPollError(null);

    const atEnd = nearEnd();
    const latest = dataRef.current ?? current;
    const gone = new Set(removed.filter((id) => !hiddenHere.current.has(id)));
    const { added } = merge(latest.messages, fresh);
    const shownAdded = added.filter((m) => !gone.has(m.messageId));
    update((d) => ({
      ...d,
      messages: merge(d.messages, fresh).messages.filter((m) => !gone.has(m.messageId)),
      nextAfter,
      serverTime,
    }));
    const incoming = shownAdded.filter((m) => !m.fromYou);
    if (incoming.length > 0) lastArrival.current = Date.now();
    setPollDelay(eventChatPollInterval(Date.now() - lastArrival.current));
    if (shownAdded.length > 0) {
      if (atEnd) {
        setNewIds(new Set(shownAdded.map((m) => m.messageId)));
        pendingScroll.current = "new";
        queueAnnouncement(incoming.map((m) => m.sender));
        markRead(shownAdded.at(-1)?.seq);
      } else if (incoming.length > 0) {
        firstNewId.current ??= incoming[0].messageId;
        setNewCount((n) => n + incoming.length);
      }
    }
  }, [eventId, getToken, update, lose, show, nearEnd, queueAnnouncement, markRead, announce]);

  useVisibleInterval(poll, pollDelay, { enabled: view.status === "ready" });

  // The state (on, off, read-only, timed out) changes underneath: read it again now and then.
  const refreshState = useCallback(async () => {
    const generation = generationRef.current;
    try {
      const state = await getEventChat(eventId, getToken);
      if (generationRef.current !== generation) return;
      if (!state.me.member || state.phase === "deleted") {
        const gone = goneFor(state);
        show(gone ? { status: "gone", reason: gone, state } : { status: "outside", state });
        return;
      }
      setLocalClosed((local) => (local?.kind === "muted" && !state.me.mutedUntil ? null : local));
      update((d) => ({ ...d, state }));
    } catch {
      // The poll says when Sheltüh can't be reached; the state is read again next time.
    }
  }, [eventId, getToken, show, update]);
  useVisibleInterval(refreshState, STATE_REFRESH_MS, { enabled: view.status === "ready" });

  // Online and offline.
  const deliverRef = useRef<(p: PendingMessage) => void>(() => undefined);
  useEffect(() => {
    const sync = () => {
      const online = navigator.onLine !== false;
      setOffline(!online);
      if (online) for (const p of pendingRef.current) if (p.status === "offline") deliverRef.current(p);
    };
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  // A busy room's countdown, then the waiting messages send themselves.
  useEffect(() => {
    if (busyUntil === null) return;
    const remaining = busyUntil - Date.now();
    if (remaining <= 0) {
      queueMicrotask(() => {
        setBusyUntil(null);
        for (const p of pendingRef.current) if (p.status === "waiting") deliverRef.current(p);
      });
      return;
    }
    const timer = setTimeout(() => setTick((n) => n + 1), Math.min(1000, remaining));
    return () => clearTimeout(timer);
  }, [busyUntil, tick]);

  // A timeout ends: the composer comes back without a reload.
  const mutedUntil = data ? closedReason(data.state, { now: new Date(), eventEndsAt: event?.endsAt, local: localClosed }) : null;
  const muteEnds = mutedUntil?.kind === "muted" ? mutedUntil.until : null;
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
      markRead(dataRef.current?.messages.at(-1)?.seq);
    };
    section?.addEventListener("scroll", check, { passive: true });
    window.addEventListener("scroll", check, { passive: true });
    return () => {
      section?.removeEventListener("scroll", check);
      window.removeEventListener("scroll", check);
    };
  }, [newCount, nearEnd, markRead]);

  function setPendingList(change: (list: PendingMessage[]) => PendingMessage[]) {
    setPending((list) => {
      const next = change(list);
      pendingRef.current = next;
      return next;
    });
  }

  function patchPending(clientId: string, patch: Partial<PendingMessage>) {
    setPendingList((list) => list.map((p) => (p.clientId === clientId ? { ...p, ...patch } : p)));
  }

  async function deliver(p: PendingMessage) {
    const generation = generationRef.current;
    patchPending(p.clientId, { status: "sending", error: undefined });
    try {
      const message = await sendEventChatMessage(eventId, { body: p.body, clientId: p.clientId }, getToken);
      if (generationRef.current !== generation) return;
      setPendingList((list) => list.filter((x) => x.clientId !== p.clientId));
      update((d) => ({ ...d, messages: merge(d.messages, [message]).messages }));
      setFast(false);
      lastArrival.current = Date.now();
      setPollDelay(eventChatPollInterval(0));
      pendingScroll.current = "force";
      markRead(message.seq);
    } catch (err) {
      if (generationRef.current !== generation) return;
      sendFailed(p, err);
    }
  }
  deliverRef.current = (p) => void deliver(p);

  function sendFailed(p: PendingMessage, err: unknown) {
    const fail = () => {
      patchPending(p.clientId, { status: "failed" });
      sayAlert("Message not sent.");
    };
    if (!(err instanceof ApiError)) return fail();
    const code = errorCode(err);
    if (err.status === 0 && navigator.onLine === false) {
      setOffline(true);
      return patchPending(p.clientId, { status: "offline" });
    }
    if (err.status === 400 && err.fieldErrors?.body) {
      patchPending(p.clientId, { status: "refused", error: err.fieldErrors.body });
      return sayAlert("Message not sent.");
    }
    if (err.status === 429 && code === "busy") {
      const seconds = retryAfterSeconds(err);
      patchPending(p.clientId, { status: "waiting" });
      setBusyUntil((was) => {
        if (was === null) announce(`Lots of messages right now. Try again in ${seconds} s.`);
        return was ?? Date.now() + seconds * 1000;
      });
      return;
    }
    if (err.status === 429) {
      setFast(true);
      return fail();
    }
    if (err.status === 404) return lose();
    if (err.status === 403) {
      if (code === "muted") {
        const until = typeof err.body?.mutedUntil === "string" ? err.body.mutedUntil : null;
        if (until) setLocalClosed({ kind: "muted", until, untilEnd: false });
      } else if (code === "no_ticket") setLocalClosed({ kind: "no_ticket" });
      else if (code === "suspended") setLocalClosed({ kind: "suspended" });
      else setLocalClosed({ kind: "unverified" });
      return fail();
    }
    if (err.status === 409) void refreshState();
    fail();
  }

  function send(body: string) {
    const p: PendingMessage = {
      clientId: crypto.randomUUID(),
      body,
      createdAt: new Date().toISOString(),
      status: navigator.onLine === false ? "offline" : busyUntil !== null ? "waiting" : "sending",
    };
    setPendingList((list) => [...list, p]);
    setDraft("");
    pendingScroll.current = "force";
    if (p.status === "sending") void deliver(p);
  }

  async function loadEarlier() {
    const current = dataRef.current;
    const first = current?.messages[0]?.seq;
    if (!current || first === undefined || earlierBusy) return;
    const generation = generationRef.current;
    setEarlierBusy(true);
    setEarlierError(null);
    try {
      const page = await getEventChatMessages(eventId, getToken, { before: first });
      if (generationRef.current !== generation) return;
      const { added } = merge(dataRef.current?.messages ?? current.messages, page.items);
      update((d) => ({ ...d, messages: merge(d.messages, page.items).messages, hasEarlier: page.hasMore }));
      announce(added.length === 0 ? "No earlier messages." : `${added.length} earlier ${added.length === 1 ? "message" : "messages"} loaded.`);
      if (added[0]) pendingFocus.current = { messageId: added[0].messageId };
    } catch (err) {
      if (generationRef.current !== generation) return;
      if (err instanceof ApiError && err.status === 404) lose();
      else setEarlierError("Couldn’t load earlier messages.");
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
      setResult({ attempt, view: next });
      setJoinOpen(false);
      if (next.status === "ready") {
        pendingScroll.current = "initial";
        pendingFocus.current = "heading";
        announce("You’ve joined the chat.");
      }
      return null;
    } catch (err) {
      const message = joinFailure(err);
      if (message === null) {
        // Not there any more (404, or no ticket): the sheet closes and the screen says so.
        setJoinOpen(false);
        lose();
        return null;
      }
      setJoinError(message);
      return message;
    } finally {
      setJoinBusy(false);
    }
  }

  async function createAndJoin(displayName: string): Promise<OptInResult> {
    try {
      await saveMyProfile({ displayName, adultConfirmed: true }, getToken);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && err.fieldErrors) return { fieldErrors: err.fieldErrors };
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
    if (origin === "options") pendingFocus.current = "heading";
    else if (origin) {
      const exists = dataRef.current?.messages.some((m) => m.messageId === origin);
      pendingFocus.current = exists ? { messageId: origin } : nextFocusAfter(origin);
    }
  }

  /** The message after a removed one, else the composer. */
  function nextFocusAfter(messageId: string): Focus {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-message-id]") ?? []);
    const index = items.findIndex((li) => li.dataset.messageId === messageId);
    const next = items.slice(index + 1).find((li) => li.dataset.messageId !== messageId)?.dataset.messageId;
    return next ? { messageId: next } : "composer";
  }

  function openStep(next: ChatStep, origin: string | "options") {
    stepOrigin.current = origin;
    setStep(next);
  }

  function removeMessages(predicate: (m: EventChatMessage) => boolean) {
    update((d) => ({ ...d, messages: d.messages.filter((m) => !predicate(m)) }));
  }

  const stepHandlers: ChatStepHandlers = {
    go: (next) => (next ? setStep(next) : closeStep()),
    async onDelete(message) {
      try {
        await deleteEventChatMessage(eventId, message.messageId, getToken);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) return "Couldn’t delete it. Try again.";
      }
      const focus = nextFocusAfter(message.messageId);
      removeMessages((m) => m.messageId === message.messageId);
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
        return "Couldn’t block. Try again.";
      }
      const focus = nextFocusAfter(message.messageId);
      removeMessages((m) => !m.fromYou && m.sender.chatMemberId === who.chatMemberId);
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
        if (err instanceof ApiError && err.status === 429) return "You’ve sent a lot of reports today. Try again tomorrow.";
        if (err instanceof ApiError && err.status === 400 && err.fieldErrors?.reason) return "Choose a reason.";
        return "Couldn’t send the report. Try again.";
      }
      setStep({ kind: "reported", message });
      return null;
    },
    async onTimeout(message, choice: TimeoutChoice) {
      const untilEnd = event ? minutesUntil(event.endsAt, new Date()) : null;
      const minutes =
        choice === "10m" ? 10 : choice === "1h" ? 60 : Math.min(untilEnd ?? 60, EVENT_CHAT_MAX_MUTE_MINUTES);
      try {
        const result = await muteEventChatMember(eventId, message.sender.chatMemberId, { minutes }, getToken);
        const until = result.mutedUntil ?? new Date(Date.now() + minutes * 60_000).toISOString();
        closeStep();
        announce(`${message.sender.displayName} is timed out until ${formatEventTime(until, timeZone)}.`);
        return null;
      } catch {
        return CHANGE_ERROR;
      }
    },
    async onLeave() {
      try {
        await leaveEventChat(eventId, getToken);
      } catch {
        return "Couldn’t leave the chat. Try again.";
      }
      stepOrigin.current = null;
      setStep(null);
      autoJoin.current = false;
      pendingFocus.current = "heading";
      setPendingList(() => []);
      setAttempt((n) => n + 1);
      announce("You’ve left the chat.");
      return null;
    },
    async onSetEnabled(enabled) {
      return setEnabled(enabled);
    },
  };

  async function setEnabled(enabled: boolean): Promise<StepResult> {
    try {
      const settings = await setEventChatSettings(eventId, enabled, getToken);
      update((d) => ({ ...d, state: { ...d.state, enabled: settings.enabled, locked: settings.locked } }));
      if (view.status !== "ready") setAttempt((n) => n + 1);
      announce(settings.enabled ? "Chat is on." : "Chat is off.");
      return null;
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && errorCode(err) === "chat_locked") return "This chat is paused by Sheltüh.";
      return CHANGE_ERROR;
    }
  }

  async function hide(message: EventChatMessage) {
    try {
      const hidden = await hideEventChatMessage(eventId, message.messageId, {}, getToken);
      hiddenHere.current.add(message.messageId);
      update((d) => ({ ...d, messages: merge(d.messages, [{ ...hidden, hidden: true }]).messages }));
      pendingFocus.current = { messageId: message.messageId };
      announce("Message hidden.");
    } catch {
      sayAlert(CHANGE_ERROR);
    }
  }

  async function unhide(message: EventChatMessage) {
    try {
      const shown = await unhideEventChatMessage(eventId, message.messageId, {}, getToken);
      update((d) => ({
        ...d,
        messages: d.messages.map((m) => (m.messageId === message.messageId ? { ...shown, hidden: undefined } : m)),
      }));
      pendingFocus.current = { messageId: message.messageId };
      announce("Message unhidden.");
    } catch (err) {
      sayAlert(err instanceof ApiError && err.status === 409 ? err.message : CHANGE_ERROR);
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

  const state = view.status === "ready" ? view.data.state : view.status === "outside" ? view.state : view.status === "gone" ? (view.state ?? null) : null;
  const isHost = state?.me.isHost ?? false;

  const icon = (Icon: typeof CopyIcon) => <Icon className="size-5 shrink-0" />;
  const listHandlers: ChatListHandlers = {
    menuFor(message) {
      const copyItem: ChatMenuItem = { key: "copy", label: "Copy text", icon: icon(CopyIcon), onSelect: () => void copy(message) };
      const report: ChatMenuItem = {
        key: "report",
        label: "Report message",
        icon: icon(FlagIcon),
        onSelect: () => openStep({ kind: "report", message }, message.messageId),
      };
      const block: ChatMenuItem = {
        key: "block",
        label: `Block ${message.sender.displayName}`,
        icon: icon(BlockIcon),
        onSelect: () => openStep({ kind: "block", message }, message.messageId),
      };
      const timeout: ChatMenuItem = {
        key: "timeout",
        label: `Time out ${message.sender.displayName}`,
        icon: icon(RecentIcon),
        onSelect: () => openStep({ kind: "timeout", message }, message.messageId),
      };
      if (message.fromYou) {
        return [
          copyItem,
          {
            key: "delete",
            label: "Delete message",
            icon: icon(TrashIcon),
            danger: true,
            onSelect: () => openStep({ kind: "delete", message }, message.messageId),
          },
        ];
      }
      if (isHost) {
        if (message.hidden) {
          return [{ key: "unhide", label: "Unhide message", icon: icon(EyeIcon), onSelect: () => void unhide(message) }, timeout];
        }
        return [copyItem, { key: "hide", label: "Hide message", icon: icon(HideIcon), onSelect: () => void hide(message) }, timeout, report, block];
      }
      return message.sender.isHost ? [copyItem, report] : [copyItem, report, block];
    },
    pendingMenuFor(p) {
      const items: ChatMenuItem[] = [];
      if (p.status === "failed") items.push({ key: "retry", label: "Try again", icon: icon(RetryIcon), onSelect: () => void deliver(p) });
      items.push({ key: "edit", label: "Edit", icon: icon(CopyIcon), onSelect: () => edit(p) });
      items.push({ key: "delete", label: "Delete message", icon: icon(TrashIcon), danger: true, onSelect: () => discard(p) });
      return items;
    },
    onRetry: (p) => {
      pendingFocus.current = { pendingId: p.clientId };
      void deliver(p);
    },
    onEdit: (p) => edit(p),
    onDiscard: (p) => discard(p),
    onUnhide: (m) => void unhide(m),
  };

  function edit(p: PendingMessage) {
    setPendingList((list) => list.filter((x) => x.clientId !== p.clientId));
    setDraft(p.body);
    pendingFocus.current = "composer";
  }

  function discard(p: PendingMessage) {
    setPendingList((list) => list.filter((x) => x.clientId !== p.clientId));
    pendingFocus.current = "composer";
  }

  const rows = useMemo(
    () => (data ? buildChatRows(data.messages, pending, { now: new Date(), timeZone, event }) : []),
    [data, pending, timeZone, event],
  );

  const liveRegions = (
    <>
      <p role="status" className="sr-only">
        <span key={announcement.n}>{announcement.text}</span>
      </p>
      <p role="alert" className="sr-only">
        <span key={alert.n}>{alert.text}</span>
      </p>
    </>
  );

  const optionsItems: ChatMenuItem[] = [
    ...(isHost ? [{ key: "settings", label: "Chat settings", onSelect: () => openStep({ kind: "settings" }, "options") }] : []),
    { key: "rules", label: "Community rules", onSelect: () => openStep({ kind: "rules" }, "options") },
    ...(state?.me.member ? [{ key: "leave", label: "Leave chat", danger: true, onSelect: () => openStep({ kind: "leave" }, "options") }] : []),
  ];

  const steps = (
    <ChatSteps
      step={step}
      onClose={closeStep}
      handlers={stepHandlers}
      canBlockAfterReport={(m) => !m.sender.isHost && !m.fromYou}
      chatEnabled={state?.enabled ?? false}
      chatLocked={state?.locked ?? false}
      endsLabel={event ? minutesUntil(event.endsAt, new Date()) !== null : false}
    />
  );

  if (view.status === "loading") {
    return (
      <div className={`${PANEL_CLASS} flex-col`}>
        <div aria-busy="true" className="flex min-h-0 flex-1 flex-col">
          <h1 className="sr-only">Event chat</h1>
          <p className="sr-only">Loading the chat</p>
          <ChatSkeleton />
        </div>
        {liveRegions}
      </div>
    );
  }

  if (view.status === "error") {
    return (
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
        {liveRegions}
      </div>
    );
  }

  if (view.status === "gone") {
    const words = goneWords(view.reason, view.state, timeZone);
    const hostCanTurnOn = view.reason === "off" && isHost;
    return (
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
                    setSettingError(err);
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
        {liveRegions}
      </div>
    );
  }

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
        <ChatMenu
          label="Chat options"
          items={optionsItems}
          buttonClassName={buttonClass("outline", "sm", `${THREAD_ACTION_CLASS} shrink-0 gap-2`)}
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

  if (view.status === "outside") {
    return (
      <div className={PANEL_CLASS}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {header}
          <div className="flex flex-1 flex-col items-start justify-center gap-4 p-6">
            <p className="body-m">Join to talk with people going.</p>
            <Button variant="signal" size="lg" onClick={() => setJoinOpen(true)} className="w-full sm:w-auto">
              Join chat
            </Button>
          </div>
        </div>
        <EventRail event={event} onRules={() => openStep({ kind: "rules" }, "options")} />
        <JoinDialog
          open={joinOpen}
          onClose={() => {
            setJoinOpen(false);
            setJoinError(null);
          }}
          eventTitle={title}
          eventStartsAt={event?.startsAt}
          timeZone={timeZone}
          postingClosesAt={view.state.postingClosesAt}
          deletesAt={view.state.deletesAt}
          identity={identity.kind === "unknown" && view.state.me.joinBlocked === "no_profile" ? { kind: "none" } : identity}
          busy={joinBusy}
          error={joinError}
          onJoin={() => void join()}
          onCreateAndJoin={createAndJoin}
        />
        {steps}
        {liveRegions}
      </div>
    );
  }

  const ready = view.data;
  const closed = closedReason(ready.state, { now: new Date(), eventEndsAt: event?.endsAt, local: localClosed });
  const busySeconds = busyUntil !== null ? Math.max(0, Math.ceil((busyUntil - Date.now()) / 1000)) : null;

  const notice =
    busySeconds !== null ? (
      <p className="body-s flex items-center gap-2 text-foreground">
        <RecentIcon className="size-4 shrink-0" />
        <span>
          Lots of messages right now. Try again in <span className="tabular-nums">{busySeconds}</span> s.
        </span>
      </p>
    ) : fast ? (
      <p className="body-s flex items-center gap-2 text-foreground">
        <RecentIcon className="size-4 shrink-0" />
        {FAST}
      </p>
    ) : null;

  return (
    <div className={PANEL_CLASS}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {header}
        <section ref={sectionRef} data-chat-scroll="" aria-labelledby="chat-messages-title" className={THREAD_MESSAGES_CLASS}>
          <h2 id="chat-messages-title" className="sr-only">
            Messages
          </h2>
          {ready.hasEarlier && (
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
              <p className="body-s text-muted">Messages here are for people going to {title}.</p>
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
          {pollError && !offline && <p className="text-xs text-muted">{pollError}</p>}
          {offline && <p className="text-xs text-muted">{OFFLINE_LINE}</p>}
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
                  markRead(dataRef.current?.messages.at(-1)?.seq);
                }}
              >
                {newMessagesButtonLabel(newCount)}
                <ChevronDownIcon className="size-4" />
              </Button>
            </div>
          )}
          {closed ? (
            <p className="body-s flex min-h-11 items-center text-muted">{closedText(closed, new Date(), timeZone)}</p>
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
        onRules={() => openStep({ kind: "rules" }, "options")}
        onLeave={() => openStep({ kind: "leave" }, "options")}
      />
      {steps}
      {liveRegions}
    </div>
  );
}

/**
 * The panel: a 1px edge, radius 16; from 768 a fixed height with the messages scrolling inside. A container, so the
 * event rail shows beside the messages only where the panel has room for both (EventRail): at 1440 that's with the
 * account sidebar folded away, as the spec's 1440 frame (a 936 panel) has no sidebar.
 */
const PANEL_CLASS =
  "@container flex min-w-0 flex-1 rounded-card border border-surface-border md:h-169 md:overflow-hidden lg:h-191";

function loadFailure(err: unknown): View {
  if (err instanceof ApiError) {
    if (err.status === 404 || err.status === 503) return { status: "gone", reason: "unavailable" };
    if (err.status === 403 && errorCode(err) === "suspended") return { status: "gone", reason: "suspended" };
    if (err.status === 429) return { status: "error", message: BUSY_LOAD };
    if (err.status === 401) return { status: "error", message: "Your session has ended. Sign in again." };
    if (err.status === 403 || err.status === 0) return { status: "error", message: err.message };
  }
  return { status: "error", message: "Something went wrong. Try again." };
}

/** Why joining failed, in the sheet's words; null when the chat isn't there for them (the screen says so). */
function joinFailure(err: unknown): string | null {
  if (!(err instanceof ApiError)) return "Couldn’t join. Try again.";
  const code = errorCode(err);
  if (err.status === 0) return "You’re offline. Check your connection, then try again.";
  if (err.status === 404) return null;
  if (err.status === 403 && code === "suspended") return "Your profile can’t join chats right now.";
  if (err.status === 403 && code === "no_ticket") return null;
  if (err.status === 403) return "Confirm your email to join.";
  if (err.status === 429) return "Too many tries. Wait a minute, then try again.";
  if (err.status === 409) return err.message;
  return "Couldn’t join. Try again.";
}

function goneWords(reason: Gone, state: EventChatState | undefined, timeZone: string): { title: string; line: string } {
  switch (reason) {
    case "off":
      return { title: "Chat is off for this event", line: "The host has turned it off." };
    case "locked":
      return { title: "Chat is off for this event", line: "This chat is paused by Sheltüh." };
    case "deleted":
      return {
        title: "This chat has been deleted",
        line: `Chats and photos are deleted ${EVENT_MEDIA_KEEP_DAYS} days after the event.`,
      };
    case "not_open":
      return {
        title: "This chat isn’t open yet",
        line: state ? `It opens on ${chatDate(state.opensAt, new Date(), timeZone)}, ${formatEventTime(state.opensAt, timeZone)}.` : "It opens the day before the event.",
      };
    case "suspended":
      return { title: "This chat isn’t available", line: "Your profile can’t join chats right now." };
    case "unavailable":
      return { title: "This chat isn’t available", line: "It may have closed, or you no longer have a ticket." };
  }
}
