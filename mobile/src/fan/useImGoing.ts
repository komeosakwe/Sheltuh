import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { HostInstance } from "react-native";
import { ApiError, SignedOutError, type ApiClient } from "~/api/client";
import { addYourselfToWhosGoing, getMyGoing, setMyGoing, type GoingVia, type MyGoing } from "~/api/going";
import { ownGoing } from "~/api/own-going";
import { hasEnded, type SheltuhEvent } from "~/shared";
import { announceQueued } from "~/ui/announce";
import { useMember } from "./member/MemberProvider";
import { ADDED, addYourselfFailure, type AddYourselfFailure } from "./people/AddYourself";

export const GOING_FAILED = "Couldn’t update going. Try again.";
export const CONFIRM_EMAIL_TO_GO = "Confirm your email to say you’re going";
/** 401: the session's gone. */
export const GOING_SIGN_IN = "Sign in again to say you’re going.";
/** 409 `ended`. */
export const GOING_ENDED = "This event’s over, so going’s closed.";
/** 409 `external`: the host moved the tickets elsewhere since the page was read. */
export const GOING_EXTERNAL = "Tickets for this one are sold elsewhere now. Pull down to refresh.";
/** Who's Going's 409: no profile (private.set_going's `no_profile`). */
export const GOING_NEEDS_PROFILE = "Make your profile first: Me, then Edit profile.";
/** 429: 30 taps an hour. */
export const GOING_TOO_MANY = "That’s a lot of taps. Try again in a few minutes.";

/** What a failed change says (null: the confirm-email prompt says it instead). */
export function goingFailureText(failure: unknown, via: GoingVia): string | null {
  if (failure instanceof SignedOutError) return GOING_SIGN_IN;
  if (!(failure instanceof ApiError)) return GOING_FAILED;
  const code = typeof failure.body?.code === "string" ? failure.body.code : undefined;
  switch (failure.status) {
    case 401:
      return GOING_SIGN_IN;
    case 403:
      return null;
    case 409:
      if (code === "ended") return GOING_ENDED;
      if (code === "external") return GOING_EXTERNAL;
      return via === "whos" ? GOING_NEEDS_PROFILE : GOING_FAILED;
    case 429:
      return GOING_TOO_MANY;
    default:
      return GOING_FAILED;
  }
}

export interface ImGoing {
  /** The button is there: see `getMyGoing` for who can press it. */
  shown: boolean;
  going: boolean;
  busy: boolean;
  /** The last change failed: said once, and under the button. */
  error: string | null;
  press(opener?: RefObject<HostInstance | null>): void;
  /** Goes up after each change the server took, and each refresh: the going count reads again. */
  changes: number;
  /** Reads the account's going again (and so the count), quietly: back from checkout, it may have joined Who's Going. */
  refresh(): void;
  /** Which going a press changes (the prompt's words depend on it); null until read. */
  via: GoingVia | null;
  /** A Sheltüh-ticketed event's Who's Going is blocked for this account (see MyGoing's `blocked`). */
  blocked: MyGoing["blocked"];
  /**
   * What the going row's "Are you going too?" can offer (GoingPrompt): `going` (already), `say` (the button works:
   * an event sold elsewhere, or a ticket holder with a profile), `ticket` (Who's Going needs a ticket first),
   * `profile` (a ticket, but no Who's Going profile yet), or null: nothing (ended, closed, or not read yet).
   */
  ask: GoingAsk | null;
  /** With `blocked: "profile"`: the name on their ticket, and adding themselves with a first display name. */
  ticketName: string | undefined;
  addYourself: (displayName: string) => Promise<AddYourselfFailure | null>;
}

export type GoingAsk = "going" | "say" | "ticket" | "profile";

/**
 * App v8's Going button ("I’m going" / "Going"): the account's own going on `event`. Signed in, it's read from the API
 * and shown when it can be pressed; a tap flips it at once and the server has the last word. Signed out, it's shown
 * on an event sold elsewhere (anyone can say they're going to one) and a tap opens the sign-in prompt, then says
 * going once they've signed in. On a Sheltüh-ticketed event a ticket holder with a profile joins Who's Going, and
 * anyone else signed in says "I'm going" without a ticket (a count, no names); signed out, the button isn't shown
 * there (which one a press would change isn't known until the account's going is read). A refresh that fails keeps
 * what's shown, and one overtaken by a tap is dropped.
 */
export function useImGoing(api: ApiClient | null, event: SheltuhEvent | null, now: Date): ImGoing {
  const member = useMember();
  const id = event?.id ?? null;
  const mode = event?.ticketingMode;
  const ended = event ? hasEnded(event, now) : true;
  const [mine, setMine] = useState<({ id: string } & MyGoing) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changes, setChanges] = useState(0);
  const [refreshes, setRefreshes] = useState(0);
  const refresh = useCallback(() => setRefreshes((n) => n + 1), []);
  const taps = useRef(0);

  useEffect(() => {
    if (!api || !id || !member.signedIn || ended) return;
    const controller = new AbortController();
    const tapsBefore = taps.current;
    const dropped = () => controller.signal.aborted || taps.current !== tapsBefore;
    const unread: { id: string } & MyGoing = { id, going: false, canSet: false, via: mode === "external" ? "external" : "whos", blocked: null };
    ownGoing
      .settled(id)
      .then(() => getMyGoing(api, { id, ticketingMode: mode }, controller.signal))
      .then(
        (read) => {
          if (!dropped()) setMine({ id, ...read });
        },
        () => {
          if (!dropped()) setMine((was) => (was && was.id === id ? was : unread));
        },
      );
    return () => controller.abort();
  }, [api, id, mode, member.signedIn, ended, refreshes]);

  const current = member.signedIn && mine && mine.id === id ? mine : null;

  const change = useCallback(
    (going: boolean, via: GoingVia) => {
      if (!api || !id) return;
      taps.current += 1;
      const known = mine?.id === id ? mine : null;
      setBusy(true);
      setError(null);
      setMine((was) => (was && was.id === id ? { ...was, going } : { id, going, canSet: true, via, blocked: null }));
      setMyGoing(api, { id, ticketingMode: mode }, going, via, known).then(
        (read) => {
          setMine({ id, ...read });
          setBusy(false);
          setChanges((n) => n + 1);
          announceQueued(read.going ? "You’re going" : "Not going");
        },
        (failure: unknown) => {
          setMine((was) => (was && was.id === id ? { ...was, going: !going } : was));
          setBusy(false);
          const text = goingFailureText(failure, via);
          if (text === null) {
            member.askToConfirmEmail(CONFIRM_EMAIL_TO_GO);
            return;
          }
          setError(text);
          announceQueued(text);
        },
      );
    },
    [api, id, mode, member, mine],
  );

  const addYourself = useCallback(
    async (displayName: string): Promise<AddYourselfFailure | null> => {
      if (!api || !id) return addYourselfFailure(null);
      try {
        const read = await addYourselfToWhosGoing(api, id, displayName);
        taps.current += 1;
        setMine({ id, ...read });
        setError(null);
        setChanges((n) => n + 1);
        announceQueued(ADDED);
        return null;
      } catch (failure) {
        return addYourselfFailure(failure);
      }
    },
    [api, id],
  );

  const press = (opener?: RefObject<HostInstance | null>) => {
    if (busy) return;
    // Signed out, the button is only on an event sold elsewhere: once signed in, that's the going it says.
    if (
      !member.requireMember("going", opener, () => {
        if (mode === "external") change(true, "external");
      })
    )
      return;
    change(!(current?.going ?? false), current?.via ?? (mode === "external" ? "external" : "whos"));
  };

  const shown = !ended && Boolean(id) && (member.signedIn ? Boolean(current?.canSet) : mode === "external");
  const ask: GoingAsk | null =
    ended || !current ? null : current.going ? "going" : current.canSet ? "say" : mode === "external" ? null : current.blocked;
  return { shown, going: current?.going ?? false, busy, error, press, changes: changes + refreshes, refresh, ask, via: current?.via ?? null, blocked: current?.blocked ?? null, ticketName: current?.ticketName, addYourself };
}
