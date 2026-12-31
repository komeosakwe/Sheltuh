import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState, type PressableInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { getWaitlistStatus, joinWaitlist, leaveWaitlist, WaitlistError } from "~/api/waitlist";
import { useAuth } from "~/auth/AuthProvider";
import { useMember } from "../member/MemberProvider";
import { useConfirmEmailGate } from "../member/useConfirmEmailGate";
import {
  WAITLIST_CLOSED,
  WAITLIST_JOIN_FAILED,
  WAITLIST_LEAVE_FAILED,
  WAITLIST_UNAVAILABLE,
  type WaitlistOutcome,
  type WaitlistState,
  type WaitlistView,
} from "./WaitlistAction";

/** In "We sent a link to {email}." when the session has no address (it always should). */
const YOUR_EMAIL = "your email address";

export interface WaitlistControl {
  /** For BuyBar's `waitlist`. */
  view: WaitlistView;
  /** Join waitlist (signed out: the sign-in prompt first, then the join). Undefined without an API. */
  join?: () => void;
  /** Leave the waitlist. Undefined without an API. */
  leave?: () => void;
}

/** What's held, for one account and event (`key`): anything held for another shows as not joined. */
interface Held {
  key: string;
  state: WaitlistState;
  busy: boolean;
  error: string | null;
  /** The last join's or leave's result, for the panel's focus. */
  outcome: WaitlistOutcome | null;
}

const NOT_JOINED: WaitlistState = { kind: "not-joined" };

/** The words for a failed join or leave: the API's own when it answered, otherwise `fallback`. */
function failureWords(error: unknown, fallback: string): string {
  return error instanceof WaitlistError && error.status !== undefined && error.status > 0 && error.message ? error.message : fallback;
}

/** A failure is shown (role alert) and said, every time: iOS has no live regions, and a repeat leaves the text as it was. */
function sayFailure(words: string) {
  AccessibilityInfo.announceForAccessibility(words);
}

/**
 * A sold-out event's waitlist for the event page (docs/design/app-fan-b4.md §5.4, §6.5, §7.2), behind BuyBar's
 * WaitlistAction.
 * - **Status:** signed in, with the panel showing the waitlist (`open`), it reads whether the account is on the list
 *   when the panel mounts and again each time the app comes back to the front. Until it answers (or if the read
 *   fails), Join waitlist shows and works: joining is idempotent.
 * - **Join:** signed out, the sign-in prompt ("Sign in to join the waitlist"); once the fan has signed in from it, the
 *   join is done once (MemberProvider's pending action). Signed in, the join itself, with the account's own email
 *   (never an `email` field). An account whose email the session says isn't confirmed gets the confirm-email alert
 *   (useConfirmEmailGate: Send code) and no call, the post-sign-in join included. Each result (joined, a sent link,
 *   closed, left) is handed to the panel as an `outcome`, and WaitlistAction moves focus to what replaced the button,
 *   saying only what focus doesn't. A 400 for the missing email (the server thinks it unconfirmed while the session didn't) re-checks
 *   the session and says the join failed. A 409: closed, in the server's words.
 * - **Account not known yet** (the stored session still loading): Join shows busy, and the press goes on once it's
 *   known (the join, the prompt, or the offline alert), rather than doing nothing.
 * - **Leave:** back to not joined (focus to Join waitlist, "You’ve left the waitlist." said, by WaitlistAction).
 * - A failure shows above the button (the API's words, or "Couldn’t join …" / "Couldn’t take you off …") and is said.
 *
 * Everything is held per account and event: a sign-out, another account or another event starts afresh, and an answer
 * that lands after one of those is dropped. A status read never overwrites a join or leave: none starts while one is
 * out, and one that was out while one started or settled is dropped.
 */
export function useWaitlist(api: ApiClient | null, eventId: string | null, open: boolean): WaitlistControl {
  const { state: auth, recheckSession } = useAuth();
  const emailGate = useConfirmEmailGate();
  const member = useMember();
  const account = auth.status === "signed-in" ? auth.userId : null;
  const key = `${account ?? ""}:${eventId ?? ""}`;
  const [held, setHeld] = useState<Held>({ key, state: NOT_JOINED, busy: false, error: null, outcome: null });
  const current: Held = held.key === key ? held : { key, state: NOT_JOINED, busy: false, error: null, outcome: null };

  const joinRef = useRef<PressableInstance>(null);
  // What a join or leave reads when it runs (a pending join runs after the sign-in, from MemberProvider).
  const email = auth.status === "signed-in" ? auth.email : undefined;
  // Known unconfirmed only when the session says so (signed in with emailConfirmed false).
  const knownUnconfirmed = auth.status === "signed-in" && !auth.emailConfirmed;
  const latest = useRef({ api, eventId, key, email, knownUnconfirmed, member, emailGate, recheckSession });
  useEffect(() => {
    latest.current = { api, eventId, key, email, knownUnconfirmed, member, emailGate, recheckSession };
  });
  // The account and event whose join or leave is out (taps for it meanwhile are ignored; another event's still work).
  const busyFor = useRef<string | null>(null);
  // Joins and leaves started or settled, per account and event: a status read that saw a different count is dropped
  // (it may have been read before the change landed).
  const actions = useRef(new Map<string, number>());
  /** A join or leave for `forKey` starts: false when one is already out. */
  const start = useCallback((forKey: string) => {
    if (busyFor.current === forKey) return false;
    busyFor.current = forKey;
    actions.current.set(forKey, (actions.current.get(forKey) ?? 0) + 1);
    return true;
  }, []);
  /** It settled: not busy (unless another has started since), and older status reads are dropped. */
  const settle = useCallback((forKey: string) => {
    if (busyFor.current === forKey) busyFor.current = null;
    actions.current.set(forKey, (actions.current.get(forKey) ?? 0) + 1);
  }, []);

  /** Updates what's held for `forKey`, unless the account or event has changed since. */
  const update = useCallback((forKey: string, change: (was: Held) => Held) => {
    setHeld((was) => {
      const base = was.key === forKey ? was : { key: forKey, state: NOT_JOINED, busy: false, error: null, outcome: null };
      return change(base);
    });
  }, []);

  const runJoin = useCallback(() => {
    const { api: client, eventId: id, key: forKey } = latest.current;
    if (!client || !id || busyFor.current === forKey) return;
    // An unconfirmed email is the confirm-email alert, not a call (§5.6), the post-sign-in join's too.
    if (!latest.current.emailGate("waitlist")) return;
    if (!start(forKey)) return;
    update(forKey, (was) => ({ ...was, busy: true, error: null }));
    joinWaitlist(client, id).then(
      (result) => {
        settle(forKey);
        if (latest.current.key !== forKey) return;
        if (result.status === "joined") {
          update(forKey, () => ({
            key: forKey,
            state: { kind: "joined", already: result.alreadyJoined, maskedEmail: result.maskedEmail },
            busy: false,
            error: null,
            outcome: { kind: "joined" },
          }));
        } else {
          const address = latest.current.email ?? YOUR_EMAIL;
          update(forKey, () => ({
            key: forKey,
            state: { kind: "confirmation-sent", email: address, hours: result.expiresInHours },
            busy: false,
            error: null,
            outcome: { kind: "confirmation-sent" },
          }));
        }
      },
      (error: unknown) => {
        settle(forKey);
        if (latest.current.key !== forKey) return;
        if (error instanceof WaitlistError && error.kind === "unconfirmed") {
          // The server needed an address: the email isn't confirmed after all (it changed since the gate), or the
          // session's view of it is stale. Only the session's own word brings up the alert; otherwise the session is
          // checked again (the next Join gates on what it finds) and the failure is said plainly.
          if (latest.current.knownUnconfirmed) {
            update(forKey, (was) => ({ ...was, busy: false }));
            latest.current.emailGate("waitlist");
            return;
          }
          void latest.current.recheckSession().catch(() => undefined);
          update(forKey, (was) => ({ ...was, busy: false, error: WAITLIST_JOIN_FAILED }));
          sayFailure(WAITLIST_JOIN_FAILED);
          return;
        }
        if (error instanceof WaitlistError && error.kind === "closed") {
          const message = error.message || WAITLIST_CLOSED;
          update(forKey, () => ({ key: forKey, state: { kind: "closed", message }, busy: false, error: null, outcome: { kind: "closed" } }));
          return;
        }
        const words = failureWords(error, WAITLIST_JOIN_FAILED);
        update(forKey, (was) => ({ ...was, busy: false, error: words }));
        sayFailure(words);
      },
    );
  }, [update, start, settle]);

  // A Join pressed while the account is still being read (the stored session loading): the event it was for. The
  // button is busy meanwhile, and the press goes on once the account is known (the join, or the sign-in prompt).
  const [joinWhenKnown, setJoinWhenKnown] = useState<{ eventId: string | null } | null>(null);
  // The press above that has gone on (each press is its own object), so it goes on once.
  const goneOn = useRef<{ eventId: string | null } | null>(null);

  const join = useCallback(() => {
    const { eventId: askedFor, key: forKey, member: now } = latest.current;
    if (busyFor.current === forKey) return;
    if (now.status === "loading") {
      if (auth.status === "unconfigured") {
        // A build without its public env can't sign in (the app says so before any event shows; this is a backstop).
        update(forKey, (was) => ({ ...was, error: WAITLIST_UNAVAILABLE }));
        sayFailure(WAITLIST_UNAVAILABLE);
      } else setJoinWhenKnown({ eventId: askedFor });
      return;
    }
    // Signed out: the prompt, and the join once they've signed in from it (for this event, if the page still shows it).
    const resume = () => {
      if (latest.current.eventId === askedFor) runJoin();
    };
    if (!now.requireMember("waitlist", joinRef, resume)) return;
    runJoin();
  }, [runJoin, update, auth.status]);

  useEffect(() => {
    if (joinWhenKnown === null || member.status === "loading" || goneOn.current === joinWhenKnown) return;
    goneOn.current = joinWhenKnown;
    if (joinWhenKnown.eventId === eventId) join();
  }, [joinWhenKnown, member.status, eventId, join]);
  const waitingOnAccount = joinWhenKnown !== null && joinWhenKnown.eventId === eventId && member.status === "loading";

  const leave = useCallback(() => {
    const { api: client, eventId: id, key: forKey } = latest.current;
    if (!client || !id || !start(forKey)) return;
    update(forKey, (was) => ({ ...was, busy: true, error: null }));
    leaveWaitlist(client, id).then(
      () => {
        settle(forKey);
        if (latest.current.key !== forKey) return;
        update(forKey, () => ({ key: forKey, state: NOT_JOINED, busy: false, error: null, outcome: { kind: "left" } }));
      },
      (error: unknown) => {
        settle(forKey);
        if (latest.current.key !== forKey) return;
        const words = failureWords(error, WAITLIST_LEAVE_FAILED);
        update(forKey, (was) => ({ ...was, busy: false, error: words }));
        sayFailure(words);
      },
    );
  }, [update, start, settle]);

  // The status: when the panel mounts signed in, and on each return to the app. A failed read keeps what's shown.
  useEffect(() => {
    if (!api || !eventId || !open || !account) return;
    const forKey = `${account}:${eventId}`;
    const controller = new AbortController();
    const read = () => {
      // Not while a join or leave is out: its answer is what counts.
      if (busyFor.current === forKey) return;
      const seen = actions.current.get(forKey) ?? 0;
      getWaitlistStatus(api, eventId, controller.signal).then(
        (status) => {
          if (controller.signal.aborted || (actions.current.get(forKey) ?? 0) !== seen || busyFor.current === forKey) return;
          update(forKey, (was) => {
            if (status.joined && status.maskedEmail) {
              // On the list from before (as the web's WaitlistBlock says it): "already", unless joined just now.
              const already = was.state.kind === "joined" ? was.state.already : true;
              return { ...was, state: { kind: "joined", already, maskedEmail: status.maskedEmail } };
            }
            // Off the list (left from an email, say): Join again. A closed waitlist or a sent link stays as it was.
            return !status.joined && was.state.kind === "joined" ? { ...was, state: NOT_JOINED } : was;
          });
        },
        () => undefined,
      );
    };
    read();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") read();
    });
    return () => {
      controller.abort();
      subscription.remove();
    };
  }, [api, eventId, open, account, update]);

  return {
    view: { state: current.state, busy: current.busy || waitingOnAccount, error: current.error, outcome: current.outcome, joinRef },
    join: api ? join : undefined,
    leave: api ? leave : undefined,
  };
}
