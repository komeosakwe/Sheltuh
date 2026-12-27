"use client";

import { useEffect, useState } from "react";
import { track } from "@/lib/analytics";
import { ApiError, type GetToken } from "@/lib/api/client";
import { getGoingSummary, getMyGoingStatus, listGoingAttendees, setGoing, unsetGoing } from "@/lib/api/going";
import type { GoingAttendee, GoingSummary, ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError, type AuthContextValue } from "@/lib/auth/AuthContext";
import { useAccountToken } from "@/lib/auth/useAccountToken";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { fetchMyProfile } from "@/lib/auth/useProfile";
import { endSentence } from "@/lib/display-name";
import type { SheltuhEvent } from "@/lib/types";
import { createOptInProfile, GENERIC_MUTATION_ERROR, mutationErrorMessage } from "./shared";
import type { OptInResult } from "./useOptInFields";
import { splitSelf } from "./WhosGoingProvider";

/** What the buyer can do about Who's Going from their order's page. */
export type BookedGoingState =
  | { status: "loading" }
  /** Nothing to offer: it can't work for this event or this account, or that couldn't be found out. */
  | { status: "hidden" }
  /** Signed in, and a ticket is needed that this account doesn't hold. Hidden too, but for someone who just signed in for it. */
  | { status: "not-eligible" }
  | { status: "signed-out"; count: number | null; /** The account has to be the ticket's. */ needsTicket: boolean }
  | {
      status: "ready";
      going: boolean;
      profile: ProfileRecord | null;
      /** How many are going, this member included once they are; null while the API withholds it (under three). */
      count: number | null;
      /** Others going, for the faces: only for a member who may see names. */
      others: GoingAttendee[];
    };

interface Held {
  key: string;
  state: BookedGoingState;
  busy: "join" | "leave" | null;
  error: string | null;
  /** For the one polite live region. */
  said: string;
  /** They added themselves on this page, so it ends on Undo, however the page is turned or paged since. */
  added: boolean;
}

export interface BookedGoing extends Omit<Held, "key"> {
  /** The account and event this is about: a new one starts afresh. */
  key: string;
  join: () => Promise<void>;
  leave: () => Promise<void>;
  /** For the faces' photos. */
  getToken: GetToken | undefined;
  createProfileAndJoin: (displayName: string) => Promise<OptInResult>;
}

const HIDDEN: BookedGoingState = { status: "hidden" };
const LOADING: BookedGoingState = { status: "loading" };

/** Outside an AuthProvider: no account, so no token. */
const NO_ACCOUNT: Pick<AuthContextValue, "status" | "userId" | "email" | "getAccessTokenFor"> = {
  status: "signed-out",
  userId: undefined,
  email: undefined,
  getAccessTokenFor: () => Promise.reject(new SessionExpiredError()),
};

async function load(eventId: string, getToken: GetToken | undefined): Promise<BookedGoingState> {
  const countOf = (summary: GoingSummary) => (summary.countHidden ? null : summary.count);
  if (!getToken) {
    const summary = await getGoingSummary(eventId);
    return summary.closed ? HIDDEN : { status: "signed-out", count: countOf(summary), needsTicket: Boolean(summary.needsTicket) };
  }
  const [summary, me, profile, faces] = await Promise.all([
    getGoingSummary(eventId),
    getMyGoingStatus(eventId, getToken),
    fetchMyProfile(getToken),
    // Refused without a profile, and rate-limited: the offer works without the faces.
    listGoingAttendees(eventId, getToken).catch(() => null),
  ]);
  if (summary.closed || profile?.suspended) return HIDDEN;
  // Another account might do when a ticket is what's missing; never for an email that isn't verified.
  if (!me.going && !me.eligible) return me.needs === "ticket" ? { status: "not-eligible" } : HIDDEN;
  return { status: "ready", going: me.going, profile, count: countOf(summary), others: faces ? splitSelf(faces.items).others : [] };
}

/**
 * Who's Going for someone who has just bought (components/whos-going/BookedGoing.tsx), loaded once for the order's
 * page. The server decides who may be shown (`eligible`; private.set_going checks again on the way in); any failure to
 * find out hides the offer, as the ticket and the share mustn't wait on it. Nobody is added except by `join` or
 * `createProfileAndJoin`, which only the button calls.
 */
export function useBookedGoing({
  event,
  eventSettled,
  open,
}: {
  /** The event's public page, once loaded: it has the id. */
  event: SheltuhEvent | null;
  /** Whether `event` is the final answer. */
  eventSettled: boolean;
  /** The order is paid, and its event listed and still to end. */
  open: boolean;
}): BookedGoing {
  const auth = useOptionalAuth();
  const authStatus = auth?.configured ? auth.status : "signed-out";
  // This account's token only: signed in as someone else in another tab, nothing is asked or changed as them.
  const accountToken = useAccountToken(auth ?? NO_ACCOUNT);
  const getToken = authStatus === "signed-in" ? accountToken : undefined;
  const eventId = open && event && event.ticketingMode !== "external" ? event.id : null;
  const key = `${eventId ?? ""}|${authStatus}|${auth?.userId ?? auth?.email ?? ""}`;
  const [held, setHeld] = useState<Held | null>(null);

  useEffect(() => {
    if (!eventId || authStatus === "loading") return;
    let cancelled = false;
    const settle = (state: BookedGoingState) => {
      if (!cancelled) setHeld({ key, state, busy: null, error: null, said: "", added: false });
    };
    load(eventId, getToken).then(settle, () => settle(HIDDEN));
    return () => {
      cancelled = true;
    };
  }, [eventId, authStatus, key, getToken]);

  /** Applies to this account and event only: an answer for an earlier one changes nothing. */
  const change = (next: Partial<Omit<Held, "key">>) => setHeld((was) => (was?.key === key ? { ...was, ...next } : was));

  const current = held?.key === key ? held : null;
  const state = !open ? HIDDEN : !eventSettled ? LOADING : !eventId ? HIDDEN : (current?.state ?? LOADING);
  const busy = current?.busy ?? null;

  function listed(profile: ProfileRecord | null) {
    if (state.status !== "ready") return;
    if (event) track("whos_going_opted_in", { event_slug: event.slug });
    change({
      state: { ...state, going: true, profile, count: state.count === null ? null : state.count + 1 },
      busy: null,
      error: null,
      added: true,
      said: profile ? `You're now shown as going as ${endSentence(profile.displayName)}` : "You're now shown as going.",
    });
  }

  async function join() {
    if (!eventId || !getToken || busy || state.status !== "ready") return;
    change({ busy: "join", error: null });
    try {
      const answer = await setGoing(eventId, getToken);
      if (answer.going) listed(state.profile);
      else change({ busy: null, error: GENERIC_MUTATION_ERROR });
    } catch (err) {
      change({
        busy: null,
        error: mutationErrorMessage(err),
        // Their profile has gone (deleted in another tab): back to the name and 18+.
        ...(err instanceof ApiError && err.status === 409 ? { state: { ...state, profile: null } } : {}),
      });
    }
  }

  async function leave() {
    if (!eventId || !getToken || busy || state.status !== "ready") return;
    change({ busy: "leave", error: null });
    try {
      await unsetGoing(eventId, getToken);
      change({ state: { ...state, going: false, count: state.count === null ? null : Math.max(0, state.count - 1) }, busy: null, said: "You're no longer shown as going." });
    } catch (err) {
      change({ busy: null, error: mutationErrorMessage(err) });
    }
  }

  async function createProfileAndJoin(displayName: string): Promise<OptInResult> {
    if (!eventId || !getToken || state.status !== "ready") return { message: GENERIC_MUTATION_ERROR };
    change({ busy: "join", error: null });
    const saved = await createOptInProfile(displayName, getToken);
    if ("failed" in saved) {
      change({ busy: null });
      return saved.failed;
    }
    // The profile exists now, so trying again is one tap.
    const notAdded = (error: string) => change({ state: { ...state, profile: saved.profile }, busy: null, error });
    try {
      const answer = await setGoing(eventId, getToken);
      if (answer.going) listed(saved.profile);
      else notAdded(GENERIC_MUTATION_ERROR);
    } catch (err) {
      notAdded(mutationErrorMessage(err));
    }
    return null;
  }

  return { key, state, busy, error: current?.error ?? null, said: current?.said ?? "", added: current?.added ?? false, join, leave, createProfileAndJoin, getToken };
}
