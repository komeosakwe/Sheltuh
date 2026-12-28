"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, isApiConfigured, type GetToken } from "@/lib/api/client";
import { getGoingSummary, getMyGoingStatus, listGoingAttendees } from "@/lib/api/going";
import type { GoingAttendee, MyGoingStatus, ProfileRecord } from "@/lib/api/types";
import { NO_ACCOUNT, useAccountToken } from "@/lib/auth/useAccountToken";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { fetchMyProfile } from "@/lib/auth/useProfile";
import { GOING_COUNT_MIN } from "@/lib/event-card";
import { getSampleGoing } from "@/lib/sample-going";
import type { TicketingMode } from "@/lib/ticketing";

/** Below this many people, no number is shown anywhere (honest at small numbers). Cards share it. */
export const COUNT_THRESHOLD = GOING_COUNT_MIN;

export type GoingViewer =
  | { kind: "signed-out" }
  | {
      kind: "signed-in";
      email?: string;
      me: MyGoingStatus;
      profile: ProfileRecord | null;
      /**
       * The API won't show this member names (403): they have no profile yet,
       * their email isn't verified, or they're suspended. Which one is read
       * from `profile` (null = no profile; suspended; otherwise unverified).
       */
      namesDenied: boolean;
      /** Names are rate-limited just now (429): try again in a few minutes. */
      namesRateLimited: boolean;
      /** The viewer's own entry from the list, if they're going. */
      self?: GoingAttendee;
    };

export interface GoingData {
  /** Ended, or switched off for this event: nothing is shown. */
  closed: boolean;
  /** Everyone opted in, the viewer included. 0 when `countHidden`. */
  count: number;
  /** Fewer than three are going (0, 1 or 2): the API withholds the number, so none is shown. */
  countHidden: boolean;
  /** Adding yourself needs a ticket (GoingSummary.needsTicket, the server's rule). Absent: it doesn't. */
  needsTicket?: true;
  /** Other people going, loaded so far (the viewer's own entry is kept in `viewer.self`). null = no names for this viewer. */
  attendees: GoingAttendee[] | null;
  nextCursor?: string;
  viewer: GoingViewer;
}

export type GoingLoadState = { status: "loading" } | { status: "error" } | { status: "ready"; data: GoingData };

export interface WhosGoingEvent {
  id: string;
  slug: string;
  title: string;
}

interface WhosGoingContextValue {
  mode: "demo" | "live";
  event: WhosGoingEvent;
  state: GoingLoadState;
  /** Reloads everything (after a load error). */
  retry: () => void;
  /** Applies a local change after a successful mutation or "Show more" (live only). */
  update: (change: (data: GoingData) => GoingData) => void;
  getToken?: GetToken;
}

const LOADING: GoingLoadState = { status: "loading" };

/**
 * An external event's Who's Going: always closed, in demo and live alike.
 * It has its own count-only going (ExternalGoing), so the API reads this one
 * as closed too, and set_going refuses it; no request is made for it.
 */
const CLOSED: GoingLoadState = {
  status: "ready",
  data: { closed: true, count: 0, countHidden: false, attendees: null, viewer: { kind: "signed-out" } },
};

const WhosGoingContext = createContext<WhosGoingContextValue | undefined>(undefined);

function isStatus(err: unknown, status: number) {
  return err instanceof ApiError && err.status === status;
}

/** Splits the viewer's own entry out of a page of attendees. */
export function splitSelf(items: GoingAttendee[]) {
  return { self: items.find((a) => a.isYou), others: items.filter((a) => !a.isYou) };
}

async function loadGoing(eventId: string, getToken: GetToken | undefined, email: string | undefined): Promise<GoingData> {
  if (!getToken) {
    const summary = await getGoingSummary(eventId);
    return {
      closed: summary.closed,
      count: summary.count,
      countHidden: summary.countHidden,
      needsTicket: summary.needsTicket,
      attendees: null,
      viewer: { kind: "signed-out" },
    };
  }

  const [summary, me, page, profile] = await Promise.allSettled([
    getGoingSummary(eventId),
    getMyGoingStatus(eventId, getToken),
    listGoingAttendees(eventId, getToken),
    fetchMyProfile(getToken),
  ]);
  if (summary.status === "rejected") throw summary.reason;
  if (summary.value.closed) {
    return { closed: true, count: 0, countHidden: false, attendees: null, viewer: { kind: "signed-out" } };
  }
  if (profile.status === "rejected") throw profile.reason;

  // A 403 from the member-only endpoints means this member can't see names or
  // opt in yet (unverified email): show the count, not an error.
  let status: MyGoingStatus;
  if (me.status === "fulfilled") status = me.value;
  else if (isStatus(me.reason, 403)) {
    status = { going: false, eligible: false, hasProfile: profile.value !== null, needs: "verified-email" };
  } else throw me.reason;

  let namesDenied = false;
  let namesRateLimited = false;
  let attendees: GoingAttendee[] | null = null;
  let self: GoingAttendee | undefined;
  let nextCursor: string | undefined;
  if (page.status === "fulfilled") {
    const split = splitSelf(page.value.items);
    attendees = split.others;
    self = split.self;
    nextCursor = page.value.nextCursor;
  } else if (isStatus(page.reason, 403)) {
    namesDenied = true;
  } else if (isStatus(page.reason, 429)) {
    namesRateLimited = true;
  } else {
    throw page.reason;
  }

  return {
    closed: false,
    count: summary.value.count,
    countHidden: summary.value.countHidden,
    needsTicket: summary.value.needsTicket,
    attendees,
    nextCursor,
    viewer: { kind: "signed-in", email, me: status, profile: profile.value, namesDenied, namesRateLimited, self },
  };
}

/**
 * Loads Who's Going once per event page and shares it between the panel in
 * the aside and the phone summary link under the title (no second request).
 * Demo mode (no API, or a sample event with no organiser, the same gate as
 * TicketSelector) uses fixed sample names and never calls the API. An
 * external event (tickets sold on another site) is closed in both modes,
 * with no request. So is a demo event once it has ended (its `endsAt`, or
 * `startsAt` with no end), as the live API closes a real one.
 */
export function WhosGoingProvider({
  event,
  children,
}: {
  event: {
    id: string;
    slug: string;
    title: string;
    organiserId?: string;
    ticketingMode?: TicketingMode;
    /** Demo only (live asks the API): an ended event's list is closed. */
    startsAt?: string;
    endsAt?: string;
  };
  children: ReactNode;
}) {
  const external = event.ticketingMode === "external";
  const live = isApiConfigured && Boolean(event.organiserId);
  const fetches = live && !external;
  const auth = useOptionalAuth();
  const authStatus = auth?.configured ? auth.status : "signed-out";
  const email = auth?.email;
  // This account's token only: signed in as someone else in another tab, nothing is asked or changed as them.
  const accountToken = useAccountToken(auth ?? NO_ACCOUNT);
  const getToken = authStatus === "signed-in" ? accountToken : undefined;

  const [attempt, setAttempt] = useState(0);
  // Results are tagged with the request they answer, so a sign-in, sign-out
  // or retry reads as "loading" at once, without resetting state in an effect.
  const key = `${event.id}|${authStatus}|${auth?.userId ?? ""}|${email ?? ""}|${attempt}`;
  const [result, setResult] = useState<{ key: string; state: GoingLoadState } | null>(null);

  useEffect(() => {
    if (!fetches || authStatus === "loading") return;
    let cancelled = false;
    loadGoing(event.id, getToken, email).then(
      (data) => {
        if (!cancelled) setResult({ key, state: { status: "ready", data } });
      },
      () => {
        if (!cancelled) setResult({ key, state: { status: "error" } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [fetches, authStatus, key, event.id, getToken, email]);

  // The time of the first render: a demo list closes on the next visit after its event ends, never mid-view.
  const [mountedAt] = useState(() => Date.now());
  const endMs = Date.parse(event.endsAt ?? event.startsAt ?? "");
  const ended = Number.isFinite(endMs) && endMs <= mountedAt;

  const demoState = useMemo<GoingLoadState>(() => {
    if (external || ended) return CLOSED;
    const sample = getSampleGoing(event.id);
    return {
      status: "ready",
      data: {
        closed: false,
        count: sample.count,
        countHidden: sample.count < COUNT_THRESHOLD,
        // The sample members' profiles exist only in the demo: with an API, every name is plain text.
        attendees: isApiConfigured
          ? sample.attendees.map(({ attendeeId, displayName }) => ({ attendeeId, displayName, isYou: false }))
          : sample.attendees,
        viewer: { kind: "signed-out" },
      },
    };
  }, [event.id, external, ended]);

  const state: GoingLoadState = !live
    ? demoState
    : external
      ? CLOSED
      : result?.key === key
        ? result.state
        : LOADING;

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const update = useCallback(
    (change: (data: GoingData) => GoingData) =>
      setResult((current) =>
        current && current.key === key && current.state.status === "ready"
          ? { key, state: { status: "ready", data: change(current.state.data) } }
          : current,
      ),
    [key],
  );

  const value = useMemo<WhosGoingContextValue>(
    () => ({
      mode: live ? "live" : "demo",
      event: { id: event.id, slug: event.slug, title: event.title },
      state,
      retry,
      update,
      getToken,
    }),
    [live, event.id, event.slug, event.title, state, retry, update, getToken],
  );

  return <WhosGoingContext.Provider value={value}>{children}</WhosGoingContext.Provider>;
}

export function useWhosGoing(): WhosGoingContextValue {
  const ctx = useContext(WhosGoingContext);
  if (!ctx) throw new Error("useWhosGoing must be used within a WhosGoingProvider.");
  return ctx;
}
