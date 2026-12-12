import type { RefObject } from "react";
import { StyleSheet, View, type HostInstance } from "react-native";
import { ProviderButtons, type ProviderOutcome, type ProviderTap } from "~/auth/ProviderButtons";
import { useOfferedProviders } from "~/auth/useOfferedProviders";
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
  /** Continue with Apple or Google was tapped: the sheet stays open, busy, under the provider's own sheet. */
  onProviderStart: (tap: ProviderTap) => void;
  /**
   * That sign-in ended (even if the sheet was closed meanwhile); `error`, a failure's words. True when the failure
   * was said elsewhere (an alert), so the sheet's error line stays empty.
   */
  onProviderSettled: (tap: ProviderTap, outcome: ProviderOutcome, error?: string) => boolean;
  onClose: () => void;
  /** The control that opened it (a Save or Follow button): focus goes back to it on close. */
  returnFocusTo?: RefObject<HostInstance | null>;
}

/**
 * The sheet a signed-out fan gets on Save or Follow (docs/design/app-fan-b1.md §5.10): Continue with Apple or Google
 * when this phone offers them (signing in here, then the save or follow), then Sign in or Create an account (the fan
 * side's own screens, which come back here, then do the save or follow). The close button, the scrim, Android's back
 * and VoiceOver's escape dismiss it. Rendered once, by MemberProvider, so it asks the device about Apple at start-up.
 */
export function SignInPrompt({ visible, reason, onSignIn, onSignUp, onProviderStart, onProviderSettled, onClose, returnFocusTo }: Props) {
  const providers = useOfferedProviders();
  return (
    <Sheet visible={visible} title={signInPromptTitle(reason)} onClose={onClose} returnFocusTo={returnFocusTo}>
      <AppText tone="muted">{signInPromptBody(reason)}</AppText>
      <ProviderButtons providers={providers} placement="sheet" onStart={onProviderStart} onSettled={onProviderSettled} />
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
