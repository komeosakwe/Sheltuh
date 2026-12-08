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
  onClose: () => void;
  /** The control that opened it (a Save or Follow button): focus goes back to it on close. */
  returnFocusTo?: RefObject<HostInstance | null>;
}

/**
 * The sheet a signed-out fan gets on Save or Follow: Sign in (the fan side's own sign-in, which comes back here) or
 * Not now. Rendered once, by MemberProvider; screens open it through `requireMember`.
 */
export function SignInPrompt({ visible, reason, onSignIn, onClose, returnFocusTo }: Props) {
  return (
    <Sheet visible={visible} title={signInPromptTitle(reason)} onClose={onClose} returnFocusTo={returnFocusTo}>
      <AppText tone="muted">{signInPromptBody(reason)}</AppText>
      <View style={styles.actions}>
        <Button variant="signal" label="Sign in" onPress={onSignIn} />
        <Button variant="outline" label="Not now" onPress={onClose} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: { rowGap: space(1.5) },
});
