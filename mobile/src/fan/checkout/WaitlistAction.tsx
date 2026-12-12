import { useEffect, useRef, type RefObject } from "react";
import { StyleSheet, View, type HostInstance, type PressableInstance, type TextInstance } from "react-native";
import { space } from "~/theme/tokens";
import { announceQueued, focusOn } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";

export const WAITLIST_NOTE = "We’ll email you if tickets come up. Joining doesn’t hold a ticket.";
export const WAITLIST_JOIN_FAILED = "Couldn’t join the waitlist. Try again.";
export const WAITLIST_LEAVE_FAILED = "Couldn’t take you off the waitlist. Try again.";
export const WAITLIST_CLOSED = "The waitlist for this event is closed.";
export const WAITLIST_LEFT = "You’ve left the waitlist.";
/** In place of Join waitlist when the build has no API to join with (a demo, or a dev build without an origin). */
export const WAITLIST_UNAVAILABLE = "The waitlist isn’t available in this demo.";

/** The words of a joined state's title (shown, and said once it lands). */
export function joinedTitle(already: boolean): string {
  return already ? "You’re already on the waitlist" : "You’re on the waitlist";
}
export const CONFIRMATION_SENT_TITLE = "Check your inbox";

/** The joined state's line under its title. */
export function joinedLine(maskedEmail: string): string {
  return `We’ll email ${maskedEmail} if tickets come up.`;
}

/** The "Check your inbox" line. */
export function confirmationLine(email: string, hours: number): string {
  return `We sent a link to ${email}. Press Confirm in the email within ${hours} hours.`;
}

/**
 * Where the buyer stands on a sold-out event's waitlist (docs/design/app-fan-b4.md §5.4): not on it (the default
 * until the status is read, since joining is idempotent), on it (just now, or already), closed (the server's words,
 * when it gives them), or waiting on the email's confirmation link.
 */
export type WaitlistState =
  | { kind: "not-joined" }
  | { kind: "joined"; already: boolean; maskedEmail: string }
  | { kind: "closed"; message?: string }
  | { kind: "confirmation-sent"; email: string; hours: number };

/**
 * A join's or leave's result, just landed (a new object each time; a status read never makes one): the panel moves
 * focus to what replaced the button and says only what focus doesn't (§7.2).
 */
export interface WaitlistOutcome {
  kind: "joined" | "confirmation-sent" | "closed" | "left";
}

/** The waitlist as the event page holds it (src/fan/checkout/useWaitlist.ts), for the panel. */
export interface WaitlistView {
  state: WaitlistState;
  /** Joining (not joined) or leaving (joined) is under way. */
  busy: boolean;
  /** The last join's or leave's failure, in the words to show. */
  error: string | null;
  /** The last join's or leave's result, for focus (null until one lands). */
  outcome?: WaitlistOutcome | null;
  /** Join waitlist: focus comes back here after a leave, or when the sign-in prompt closes. */
  joinRef?: RefObject<PressableInstance | null>;
}

interface Props {
  state: WaitlistState;
  /** Joining (not joined) or leaving (joined) is under way. */
  busy?: boolean;
  /** The last join's or leave's failure, shown above the button (role alert). */
  error?: string | null;
  onJoin: () => void;
  onLeave?: () => void;
  /** The panel is collapsed: the button alone. */
  compact?: boolean;
  /** The last join's or leave's result: focus moves when a new one lands. */
  outcome?: WaitlistOutcome | null;
  /** Join waitlist (focus comes back here after a leave); the page's, so the sign-in prompt can hand focus back. */
  joinRef?: RefObject<PressableInstance | null>;
}

/**
 * Where focus goes when `outcome` lands, and what's said after it (only what the focused element doesn't say):
 * - joined: the title, then its line ("We’ll email …"); collapsed (no title), Leave the waitlist, then title and line;
 * - "Check your inbox": the title, then its line;
 * - closed: the message (it says it all);
 * - left: Join waitlist, then "You’ve left the waitlist.".
 */
function landing(
  outcome: WaitlistOutcome,
  state: WaitlistState,
  compact: boolean,
  refs: { title: RefObject<TextInstance | null>; leave: RefObject<PressableInstance | null>; closed: RefObject<TextInstance | null>; join: RefObject<PressableInstance | null> },
): { to: RefObject<HostInstance | null>; say: string | null } | null {
  if (outcome.kind === "joined" && state.kind === "joined") {
    return compact
      ? { to: refs.leave, say: `${joinedTitle(state.already)}. ${joinedLine(state.maskedEmail)}` }
      : { to: refs.title, say: joinedLine(state.maskedEmail) };
  }
  if (outcome.kind === "confirmation-sent" && state.kind === "confirmation-sent") return { to: refs.title, say: confirmationLine(state.email, state.hours) };
  if (outcome.kind === "closed" && state.kind === "closed") return { to: refs.closed, say: null };
  if (outcome.kind === "left" && state.kind === "not-joined") return { to: refs.join, say: WAITLIST_LEFT };
  return null;
}

/**
 * The sold-out panel's action (docs/design/app-fan-b4.md §5.4, §6.5), below the panel's divider: "Join waitlist" is
 * the panel's one orange button; once joined, the panel has none ("Leave the waitlist" is outlined). The titles aren't
 * live regions: when a join or leave lands, focus moves to what replaced the button (landing), so nothing is read
 * twice.
 */
export function WaitlistAction({ state, busy = false, error = null, onJoin, onLeave, compact = false, outcome = null, joinRef }: Props) {
  const titleRef = useRef<TextInstance>(null);
  const leaveRef = useRef<PressableInstance>(null);
  const closedRef = useRef<TextInstance>(null);
  const ownJoinRef = useRef<PressableInstance>(null);
  const joinTarget = joinRef ?? ownJoinRef;
  // What the outcome effect reads: the state and layout it landed in.
  const shown = useRef({ state, compact, joinTarget });
  useEffect(() => {
    shown.current = { state, compact, joinTarget };
  });
  useEffect(() => {
    if (!outcome) return;
    const now = shown.current;
    const to = landing(outcome, now.state, now.compact, { title: titleRef, leave: leaveRef, closed: closedRef, join: now.joinTarget });
    if (!to) return;
    const say = to.say;
    return focusOn(to.to, say ? () => announceQueued(say) : undefined);
  }, [outcome]);
  const errorLine = error ? (
    <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
      {error}
    </AppText>
  ) : null;
  if (state.kind === "closed") {
    return (
      <AppText ref={closedRef} variant="bodyS" tone="muted" style={styles.centred}>
        {state.message || WAITLIST_CLOSED}
      </AppText>
    );
  }
  if (state.kind === "confirmation-sent") {
    return (
      <View style={styles.block}>
        <AppText ref={titleRef} variant="itemTitle" style={styles.centred}>
          {CONFIRMATION_SENT_TITLE}
        </AppText>
        <AppText variant="bodyS" tone="muted" style={styles.centred}>
          {confirmationLine(state.email, state.hours)}
        </AppText>
      </View>
    );
  }
  if (state.kind === "joined") {
    return (
      <View style={styles.block}>
        {compact ? null : (
          <>
            <AppText ref={titleRef} variant="itemTitle" style={styles.centred}>
              {joinedTitle(state.already)}
            </AppText>
            <AppText variant="bodyS" tone="muted" style={styles.centred}>
              {joinedLine(state.maskedEmail)}
            </AppText>
          </>
        )}
        {errorLine}
        {onLeave ? <Button ref={leaveRef} variant="outline" label="Leave the waitlist" busy={busy} busyLabel="Leaving…" onPress={onLeave} /> : null}
      </View>
    );
  }
  return (
    <View style={styles.block}>
      {compact ? null : (
        <AppText variant="metaS" tone="muted" style={styles.centred}>
          {WAITLIST_NOTE}
        </AppText>
      )}
      {errorLine}
      <Button ref={joinTarget} variant="signal" label="Join waitlist" busy={busy} busyLabel="Joining…" onPress={onJoin} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { rowGap: space(1) },
  centred: { textAlign: "center" },
});
