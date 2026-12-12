import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, AppState, type PressableInstance, type TextInstance } from "react-native";
import type { ApiClient } from "~/api/client";
import { getWaitlistStatus, joinWaitlist, leaveWaitlist, WaitlistError } from "~/api/waitlist";
import { useAuth } from "~/auth/AuthProvider";
import { announceQueued, focusOn } from "~/ui/announce";
import { CONFIRM_EMAIL_TO_JOIN_WAITLIST } from "../member/member-words";
import { useMember } from "../member/MemberProvider";
import {
  CONFIRMATION_SENT_TITLE,
  joinedTitle,
  WAITLIST_CLOSED,
  WAITLIST_JOIN_FAILED,
  WAITLIST_LEAVE_FAILED,
  WAITLIST_LEFT,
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
 *   (never an `email` field). Joined: focus goes to the new title, which is said. A 400 for the missing email means
 *   the account's email isn't confirmed: the confirm-email alert (Send code), not an error line. A 409: closed, in
 *   the server's words.
 * - **Leave:** back to not joined; focus goes to Join waitlist, and "You’ve left the waitlist." is said.
 * - A failure shows above the button (the API's words, or "Couldn’t join …" / "Couldn’t take you off …") and is said.
 *
 * Everything is held per account and event: a sign-out, another account or another event starts afresh, and an answer
 * that lands after one of those is dropped. A status read that started before a join or leave never overwrites it.
 */
export function useWaitlist(api: ApiClient | null, eventId: string | null, open: boolean): WaitlistControl {
  const { state: auth } = useAuth();
  const member = useMember();
  const account = auth.status === "signed-in" ? auth.userId : null;
  const key = `${account ?? ""}:${eventId ?? ""}`;
  const [held, setHeld] = useState<Held>({ key, state: NOT_JOINED, busy: false, error: null });
  const current: Held = held.key === key ? held : { key, state: NOT_JOINED, busy: false, error: null };

  const joinRef = useRef<PressableInstance>(null);
  const titleRef = useRef<TextInstance>(null);
  // What a join or leave reads when it runs (a pending join runs after the sign-in, from MemberProvider).
  const latest = useRef({ api, eventId, key, email: auth.status === "signed-in" ? auth.email : undefined, member });
  useEffect(() => {
    latest.current = { api, eventId, key, email: auth.status === "signed-in" ? auth.email : undefined, member };
  });
  // A join or leave is out (taps meanwhile are ignored); `actions` counts them, so an older status read is dropped.
  const busy = useRef(false);
  const actions = useRef(0);

  /** Updates what's held for `forKey`, unless the account or event has changed since. */
  const update = useCallback((forKey: string, change: (was: Held) => Held) => {
    setHeld((was) => {
      const base = was.key === forKey ? was : { key: forKey, state: NOT_JOINED, busy: false, error: null };
      return change(base);
    });
  }, []);

  const runJoin = useCallback(() => {
    const { api: client, eventId: id, key: forKey } = latest.current;
    if (!client || !id || busy.current) return;
    busy.current = true;
    actions.current += 1;
    update(forKey, (was) => ({ ...was, busy: true, error: null }));
    joinWaitlist(client, id).then(
      (result) => {
        busy.current = false;
        if (latest.current.key !== forKey) return;
        if (result.status === "joined") {
          update(forKey, () => ({
            key: forKey,
            state: { kind: "joined", already: result.alreadyJoined, maskedEmail: result.maskedEmail },
            busy: false,
            error: null,
          }));
          focusOn(titleRef, () => announceQueued(joinedTitle(result.alreadyJoined)));
        } else {
          const email = latest.current.email ?? YOUR_EMAIL;
          update(forKey, () => ({ key: forKey, state: { kind: "confirmation-sent", email, hours: result.expiresInHours }, busy: false, error: null }));
          focusOn(titleRef, () => announceQueued(CONFIRMATION_SENT_TITLE));
        }
      },
      (error: unknown) => {
        busy.current = false;
        if (latest.current.key !== forKey) return;
        if (error instanceof WaitlistError && error.kind === "unconfirmed") {
          update(forKey, (was) => ({ ...was, busy: false }));
          latest.current.member.askToConfirmEmail(CONFIRM_EMAIL_TO_JOIN_WAITLIST);
          return;
        }
        if (error instanceof WaitlistError && error.kind === "closed") {
          const message = error.message || WAITLIST_CLOSED;
          update(forKey, () => ({ key: forKey, state: { kind: "closed", message }, busy: false, error: null }));
          announceQueued(message);
          return;
        }
        const words = failureWords(error, WAITLIST_JOIN_FAILED);
        update(forKey, (was) => ({ ...was, busy: false, error: words }));
        sayFailure(words);
      },
    );
  }, [update]);

  const join = useCallback(() => {
    if (busy.current) return;
    const askedFor = latest.current.eventId;
    // Signed out: the prompt, and the join once they've signed in from it (for this event, if the page still shows it).
    const resume = () => {
      if (latest.current.eventId === askedFor) runJoin();
    };
    if (!latest.current.member.requireMember("waitlist", joinRef, resume)) return;
    runJoin();
  }, [runJoin]);

  const leave = useCallback(() => {
    const { api: client, eventId: id, key: forKey } = latest.current;
    if (!client || !id || busy.current) return;
    busy.current = true;
    actions.current += 1;
    update(forKey, (was) => ({ ...was, busy: true, error: null }));
    leaveWaitlist(client, id).then(
      () => {
        busy.current = false;
        if (latest.current.key !== forKey) return;
        update(forKey, () => ({ key: forKey, state: NOT_JOINED, busy: false, error: null }));
        focusOn(joinRef, () => announceQueued(WAITLIST_LEFT));
      },
      (error: unknown) => {
        busy.current = false;
        if (latest.current.key !== forKey) return;
        const words = failureWords(error, WAITLIST_LEAVE_FAILED);
        update(forKey, (was) => ({ ...was, busy: false, error: words }));
        sayFailure(words);
      },
    );
  }, [update]);

  // The status: when the panel mounts signed in, and on each return to the app. A failed read keeps what's shown.
  useEffect(() => {
    if (!api || !eventId || !open || !account) return;
    const forKey = `${account}:${eventId}`;
    const controller = new AbortController();
    const read = () => {
      const startedAfter = actions.current;
      getWaitlistStatus(api, eventId, controller.signal).then(
        (status) => {
          if (controller.signal.aborted || actions.current !== startedAfter || busy.current) return;
          update(forKey, (was) => {
            if (status.joined && status.maskedEmail) {
              const already = was.state.kind === "joined" && was.state.already;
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
    view: { state: current.state, busy: current.busy, error: current.error, joinRef, titleRef },
    join: api ? join : undefined,
    leave: api ? leave : undefined,
  };
}
