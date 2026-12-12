import type { Ref } from "react";
import { StyleSheet, View, type PressableInstance, type TextInstance } from "react-native";
import { space } from "~/theme/tokens";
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

/** The waitlist as the event page holds it (src/fan/checkout/useWaitlist.ts), for the panel. */
export interface WaitlistView {
  state: WaitlistState;
  /** Joining (not joined) or leaving (joined) is under way. */
  busy: boolean;
  /** The last join's or leave's failure, in the words to show. */
  error: string | null;
  /** Join waitlist: focus comes back here after a leave, or when the sign-in prompt closes. */
  joinRef?: Ref<PressableInstance>;
  /** The joined (or "Check your inbox") title: focus goes here after a join. */
  titleRef?: Ref<TextInstance>;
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
  /** For moving focus to Join waitlist after a leave. */
  joinRef?: Ref<PressableInstance>;
  /** For moving focus to the new title after a join. */
  titleRef?: Ref<TextInstance>;
}

/**
 * The sold-out panel's action (docs/design/app-fan-b4.md §5.4, §6.5), below the panel's divider: "Join waitlist" is
 * the panel's one orange button; once joined, the panel has none ("Leave the waitlist" is outlined). The titles aren't
 * live regions: the page moves focus to a new one and says it once (useWaitlist), so it isn't read twice.
 */
export function WaitlistAction({ state, busy = false, error = null, onJoin, onLeave, compact = false, joinRef, titleRef }: Props) {
  const errorLine = error ? (
    <AppText variant="bodyS" tone="danger" accessibilityRole="alert" style={styles.centred}>
      {error}
    </AppText>
  ) : null;
  if (state.kind === "closed") {
    return (
      <AppText variant="bodyS" tone="muted" style={styles.centred}>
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
          {`We sent a link to ${state.email}. Press Confirm in the email within ${state.hours} hours.`}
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
              {`We’ll email ${state.maskedEmail} if tickets come up.`}
            </AppText>
          </>
        )}
        {errorLine}
        {onLeave ? <Button variant="outline" label="Leave the waitlist" busy={busy} busyLabel="Leaving…" onPress={onLeave} /> : null}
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
      <Button ref={joinRef} variant="signal" label="Join waitlist" busy={busy} busyLabel="Joining…" onPress={onJoin} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { rowGap: space(1) },
  centred: { textAlign: "center" },
});
