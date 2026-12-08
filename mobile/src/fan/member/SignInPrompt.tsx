import type { RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { Sheet } from "~/ui/Sheet";
import { signInPromptBody, signInPromptTitle, type MemberReason } from "./member-words";

interface Props {
  visible: boolean;
  /** What it's about (kept while it closes, so the words don't change as it fades). */
  reason: MemberReason;
  onSignIn: () => void;
  /** Create an account (the fan side's own sign-up, then the emailed code). */
  onSignUp: () => void;
  onClose: () => void;
  /** The control that opened it (a Save or Follow button): focus goes back to it on close. */
  returnFocusTo?: RefObject<HostInstance | null>;
}

/**
 * The sheet a signed-out fan gets on Save or Follow (docs/design/app-fan-b1.md §5.10): Sign in or Create an account
 * (the fan side's own screens, which come back here, then do the save or follow). The close button, the scrim,
 * Android's back and VoiceOver's escape dismiss it. Rendered once, by MemberProvider.
 */
export function SignInPrompt({ visible, reason, onSignIn, onSignUp, onClose, returnFocusTo }: Props) {
  return (
    <Sheet visible={visible} title={signInPromptTitle(reason)} onClose={onClose} returnFocusTo={returnFocusTo}>
      <AppText tone="muted">{signInPromptBody(reason)}</AppText>
      <View style={styles.actions}>
        <Button variant="signal" label="Sign in" onPress={onSignIn} />
        <Button variant="outline" label="Create an account" onPress={onSignUp} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: { rowGap: space(1.5) },
});
