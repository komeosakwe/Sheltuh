import { useCallback, useEffect, useState, type RefObject } from "react";
import type { HostInstance } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { getMyGoing, setMyGoing, type MyGoing } from "~/api/going";
import { hasEnded, type SheltuhEvent } from "~/shared";
import { announceQueued } from "~/ui/announce";
import { useMember } from "./member/MemberProvider";

export const GOING_FAILED = "Couldn’t update going. Try again.";
export const CONFIRM_EMAIL_TO_GO = "Confirm your email to say you’re going";

export interface ImGoing {
  /** The button is there: see `getMyGoing` for who can press it. */
  shown: boolean;
  going: boolean;
  busy: boolean;
  /** The last change failed: said once, and under the button. */
  error: string | null;
  press(opener?: RefObject<HostInstance | null>): void;
  /** Goes up after each change the server took: the going count reads again. */
  changes: number;
  /**
   * What the going row's "Are you going too?" can offer (GoingPrompt): `going` (already), `say` (the button works:
   * an event sold elsewhere, or a ticket holder with a profile), `ticket` (Who's Going needs a ticket first),
   * `profile` (a ticket, but no Who's Going profile yet), or null: nothing (ended, closed, or not read yet).
   */
  ask: GoingAsk | null;
}

export type GoingAsk = "going" | "say" | "ticket" | "profile";

/**
 * App v8's Going button ("I’m going" / "Going"): the account's own going on `event`. Signed in, it's read from the API
 * and shown when it can be pressed; a tap flips it at once and the server has the last word. Signed out, it's shown
 * on an event sold elsewhere (anyone can say they're going to one) and a tap opens the sign-in prompt, then says
 * going once they've signed in. A Sheltüh-ticketed event's going is Who's Going, for ticket holders only: signed out,
 * the button isn't shown there.
 */
export function useImGoing(api: ApiClient | null, event: SheltuhEvent | null, now: Date): ImGoing {
  const member = useMember();
  const id = event?.id ?? null;
  const mode = event?.ticketingMode;
  const ended = event ? hasEnded(event, now) : true;
  const [mine, setMine] = useState<{ id: string; going: boolean; canSet: boolean; blocked: MyGoing["blocked"] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    if (!api || !id || !member.signedIn || ended) return;
    const controller = new AbortController();
    getMyGoing(api, { id, ticketingMode: mode }, controller.signal).then(
      (read) => {
        if (!controller.signal.aborted) setMine({ id, ...read });
      },
      () => {
        if (!controller.signal.aborted) setMine({ id, going: false, canSet: false, blocked: null });
      },
    );
    return () => controller.abort();
  }, [api, id, mode, member.signedIn, ended]);

  const current = member.signedIn && mine && mine.id === id ? mine : null;

  const change = useCallback(
    (going: boolean) => {
      if (!api || !id) return;
      setBusy(true);
      setError(null);
      setMine((was) => (was && was.id === id ? { ...was, going } : { id, going, canSet: true, blocked: null }));
      setMyGoing(api, { id, ticketingMode: mode }, going).then(
        (read) => {
          setMine({ id, ...read });
          setBusy(false);
          setChanges((n) => n + 1);
          announceQueued(read.going ? "You’re going" : "Not going");
        },
        (failure: unknown) => {
          setMine((was) => (was && was.id === id ? { ...was, going: !going } : was));
          setBusy(false);
          if (failure instanceof ApiError && failure.status === 403) {
            member.askToConfirmEmail(CONFIRM_EMAIL_TO_GO);
            return;
          }
          setError(GOING_FAILED);
          announceQueued(GOING_FAILED);
        },
      );
    },
    [api, id, mode, member],
  );

  const press = (opener?: RefObject<HostInstance | null>) => {
    if (busy) return;
    if (!member.requireMember("going", opener, () => change(true))) return;
    change(!(current?.going ?? false));
  };

  const shown = !ended && Boolean(id) && (member.signedIn ? Boolean(current?.canSet) : mode === "external");
  const ask: GoingAsk | null =
    ended || !current ? null : current.going ? "going" : current.canSet ? "say" : mode === "external" ? null : current.blocked;
  return { shown, going: current?.going ?? false, busy, error, press, changes, ask };
}
