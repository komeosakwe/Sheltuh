import { useEffect, useRef, useState, type Ref } from "react";
import { ActivityIndicator, Platform, StyleSheet, View, type PressableInstance, type TextInputInstance, type TextInstance } from "react-native";
import { passwordReauthErrorCopy, providerReauthErrorCopy } from "~/auth/auth-errors";
import { useAuth, type Reauthentication } from "~/auth/AuthProvider";
import { GoogleButton } from "~/auth/GoogleButton";
import { OrDivider } from "~/auth/ProviderButtons";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { focusOn, useAnnouncement, useQueuedAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { TextField } from "~/ui/TextField";
import { TextLink } from "~/ui/TextLink";
import { ErrorLine, Section } from "./parts";
import type { ProviderGate } from "./useDeleteFlow";
import { CONFIRM_HEADING, confirmIntro, FORGOT_HINT } from "./words";

interface Props {
  /** What this account can confirm with here (§5.6's row 2). */
  method: { google: boolean; password: boolean };
  /** The signed-in account's email (the different-account lines name it). */
  email: string;
  /**
   * Why this step is back (a deletion refused: the 403's 10-minute line, or a refused confirmation), above the intro.
   * Not announced here: the screen moves focus to the heading and says it.
   */
  notice: string | null;
  /** For moving focus to the section's heading (after a 403 or a 401). */
  headingRef?: Ref<TextInstance>;
  /** Confirmed: the throwaway session's re-authentication, which the screen now owns (and ends). */
  onConfirmed: (reauth: Reauthentication) => void;
  /** "Forgot password?" (the screen asks before signing out). */
  onForgotPassword: () => void;
  /** Asked before Google's sheet opens (useDeleteFlow's providerGate): not after a deletion that may have happened. */
  beforeProvider?: () => Promise<ProviderGate>;
}

type GoogleBusy = "opening" | "checking" | null;

/**
 * Step 5, "Confirm it's you" (docs/design/account-deletion.md §5.6): Continue with Google when the account has
 * Google and this phone offers it, then "or", then the password when the account has one. Either signs the account
 * in again in a throwaway session (AuthProvider.reauthenticate, reauthenticateWithProvider), never replacing the
 * app's. A cancelled Google sheet says nothing; each failure is said once, under what failed.
 */
export function ConfirmStep({ method, email, notice, headingRef, onConfirmed, onForgotPassword, beforeProvider }: Props) {
  const auth = useAuth();
  const palette = usePalette();
  const [password, setPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [googleBusy, setGoogleBusy] = useState<GoogleBusy>(null);
  const [googleError, setGoogleError] = useState<string | null>(null);
  // One confirmation at a time, from the first tap (before the busy state has rendered).
  const underWay = useRef(false);
  const live = useRef(true);
  const googleRef = useRef<PressableInstance>(null);
  const fieldRef = useRef<TextInputInstance>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const googleStatus = googleBusy === "opening" ? "Opening Google…" : googleBusy === "checking" ? "Checking…" : null;
  // iOS has no live regions: the status lines are said, queued behind where VoiceOver's focus went as the sheet
  // closed. Android's slot is a polite live region.
  useQueuedAnnouncement(Platform.OS === "ios" ? googleStatus : null);
  // The password's error is said with the field (formError) and here, once.
  useAnnouncement(passwordError);

  /** Hands a confirmation on, or ends it when this step has gone meanwhile (left, or the account changed). */
  const confirmed = (reauth: Reauthentication) => {
    if (live.current) onConfirmed(reauth);
    else void reauth.end();
  };

  async function withGoogle() {
    if (underWay.current) return;
    underWay.current = true;
    setGoogleError(null);
    setPasswordError(null);
    setGoogleBusy("opening");
    try {
      const gate = beforeProvider ? await beforeProvider() : { go: true as const };
      if (!gate.go) {
        if (gate.error && live.current) setGoogleError(gate.error);
        return;
      }
      const result = await auth.reauthenticateWithProvider("google", { onToken: () => setGoogleBusy("checking") });
      if (result === "cancelled") {
        // iOS gives focus back to the button as Google's sheet closes; Android's picker doesn't.
        if (Platform.OS === "android") focusOn(googleRef);
        return;
      }
      confirmed(result);
    } catch (error) {
      setGoogleError(providerReauthErrorCopy(error, "google", { email, passwordToo: method.password }));
    } finally {
      underWay.current = false;
      if (live.current) setGoogleBusy(null);
    }
  }

  async function withPassword() {
    if (underWay.current) return;
    setGoogleError(null);
    if (password === "") {
      setPasswordError("Enter your password");
      fieldRef.current?.focus();
      return;
    }
    underWay.current = true;
    setPasswordError(null);
    setChecking(true);
    try {
      const reauth = await auth.reauthenticate(password);
      setPassword("");
      confirmed(reauth);
    } catch (error) {
      setPasswordError(passwordReauthErrorCopy(error, email));
    } finally {
      underWay.current = false;
      if (live.current) setChecking(false);
    }
  }

  const busy = checking || googleBusy !== null;
  return (
    <Section title={CONFIRM_HEADING} titleRef={headingRef}>
      {notice ? <ErrorLine message={notice} announce={false} /> : null}
      <AppText>{confirmIntro(method)}</AppText>
      {method.google ? (
        <View style={styles.block}>
          <GoogleButton ref={googleRef} scheme="dark" busy={busy} onPress={() => void withGoogle()} />
          <View testID="google-status" accessibilityLiveRegion="polite" style={googleStatus ? styles.line : null}>
            {googleStatus ? (
              <View style={styles.statusRow}>
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <ActivityIndicator size="small" color={palette.muted} />
                </View>
                <AppText variant="bodyS" tone="muted" style={styles.statusText}>
                  {googleStatus}
                </AppText>
              </View>
            ) : null}
          </View>
          {googleError ? (
            <View style={styles.line}>
              <ErrorLine message={googleError} />
            </View>
          ) : null}
        </View>
      ) : null}
      {method.google && method.password ? <OrDivider /> : null}
      {method.password ? (
        <View style={[styles.block, method.google ? styles.afterDivider : null]}>
          <TextField
            ref={fieldRef}
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            textContentType="password"
            autoComplete="current-password"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={() => void withPassword()}
            formError={passwordError ?? undefined}
            editable={!busy}
          />
          <View style={styles.forgot}>
            <TextLink label="Forgot password?" role="button" hint={FORGOT_HINT} onPress={onForgotPassword} disabled={busy} />
          </View>
          <ErrorLine message={passwordError} announce={false} />
          <View style={styles.confirm}>
            <Button variant="solid" label="Confirm" busy={checking} busyLabel="Checking…" onPress={() => void withPassword()} />
          </View>
        </View>
      ) : null}
    </Section>
  );
}

const styles = StyleSheet.create({
  // 16 under the intro (the section's own 8, and 8 more).
  block: { marginTop: space(1) },
  afterDivider: { marginTop: space(3) },
  line: { marginTop: space(1.5) },
  statusRow: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  statusText: { flexShrink: 1 },
  forgot: { marginTop: space(1) },
  confirm: { marginTop: space(1.5) },
});
