import * as AppleAuthentication from "expo-apple-authentication";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, View, type LayoutChangeEvent, type PressableInstance } from "react-native";
import { useLargeText } from "~/fan/large-text";
import { usePalette } from "~/theme/palette";
import { light, radius, space, TARGET_MIN } from "~/theme/tokens";
import { focusOn, useQueuedAnnouncement } from "~/ui/announce";
import { AppText } from "~/ui/AppText";
import { LegalNote } from "~/ui/LegalNote";
import { socialSignInErrorCopy } from "./auth-errors";
import { useAuth, type ProviderSignInResult } from "./AuthProvider";
import { GoogleButton, PROVIDER_BUTTON_LARGE_HEIGHT } from "./GoogleButton";
import { providerLegalLead, providerNote } from "./provider-copy";
import { PROVIDER_NAMES, type OAuthProvider } from "./social-sign-in";

/** How a tap on a provider ended: its sign-in's result, or a failure (said here, in the error line). */
export type ProviderOutcome = ProviderSignInResult | "failed";

/** One tap on a provider: the same object goes to onStart and onSettled, so a caller can tell overlapping taps apart. */
export interface ProviderTap {
  readonly provider: OAuthProvider;
}

interface Props {
  /** The providers offered (useOfferedProviders), in button order. None: nothing renders. */
  providers: readonly OAuthProvider[];
  /** `screen`: Sign in and Create an account, with a note under the pair. `sheet`: the sign-in prompt, with its privacy line. */
  placement: "screen" | "sheet";
  /** A provider was tapped (the prompt records what it was opened for). */
  onStart?: (tap: ProviderTap) => void;
  /**
   * The tap's sign-in ended; `error` is a failure's words. Called even if this block has gone meanwhile (its sheet
   * was closed), so the caller can say a failure nobody saw: it returns true when it has said the failure itself
   * (an alert), and the error line then stays empty, so it's never said twice (iOS keeps a closing sheet's content
   * mounted while it fades).
   */
  onSettled?: (tap: ProviderTap, outcome: ProviderOutcome, error?: string) => boolean | void;
  /** How many times the email form beside it has been submitted: a new submit clears the error line. */
  formSubmits?: number;
}

type Busy = { provider: OAuthProvider; phase: "opening" | "signing-in" };

/**
 * "Continue with Apple" and "Continue with Google", the "or" under them (docs/design/app-fan-b1.md §5.10a): Apple's
 * own system button (iOS), then ours for Google, full width and stacked, Apple never shorter than Google. A tap makes
 * both busy until it ends ("Opening Apple…", then "Signing in…" once the provider hands back); a cancelled sheet says
 * nothing and focus goes back to the button; a failure is said once in the error line, until the next tap or the
 * email form's next submit. A success needs nothing here: the account screens close themselves and say it
 * (useLeaveWhenSignedIn), and the prompt closes (MemberProvider).
 */
export function ProviderButtons({ providers, placement, onStart, onSettled, formSubmits = 0 }: Props) {
  const auth = useAuth();
  const palette = usePalette();
  const large = useLargeText();
  const [busy, setBusy] = useState<Busy | null>(null);
  // A failure's words, and the email form's submit count when it failed: shown until either form is used again.
  const [failure, setFailure] = useState<{ message: string; formSubmits: number } | null>(null);
  const error = failure && failure.formSubmits === formSubmits ? failure.message : null;
  // The submit count now, for a failure that lands after a submit made while it signed in.
  const latestFormSubmits = useRef(formSubmits);
  useEffect(() => {
    latestFormSubmits.current = formSubmits;
  }, [formSubmits]);
  // Google's measured height: Apple's is never less (it grows with Google's title at large text sizes, HIG).
  const [googleHeight, setGoogleHeight] = useState(0);
  // Taps while one is under way are ignored at once (before the busy state has rendered).
  const underWay = useRef(false);
  const googleRef = useRef<PressableInstance>(null);
  const lightPalette = palette.foreground === light.foreground;

  const status = busy ? (busy.phase === "opening" ? `Opening ${PROVIDER_NAMES[busy.provider]}…` : "Signing in…") : null;
  // iOS has no live regions: each new line is said, queued, as these land while the provider's sheet closes and
  // VoiceOver says where its focus went back to. Android's slot is a polite live region instead.
  useQueuedAnnouncement(Platform.OS === "ios" ? status : null);
  useQueuedAnnouncement(error);

  if (providers.length === 0) return null;

  async function start(provider: OAuthProvider) {
    if (underWay.current) return;
    underWay.current = true;
    setFailure(null);
    setBusy({ provider, phase: "opening" });
    const tap: ProviderTap = { provider };
    onStart?.(tap);
    let outcome: ProviderOutcome;
    let message: string | undefined;
    try {
      outcome = await auth.signInWithProvider(provider, { onToken: () => setBusy({ provider, phase: "signing-in" }) });
    } catch (err) {
      outcome = "failed";
      message = socialSignInErrorCopy(err, provider, providers).message;
    } finally {
      underWay.current = false;
      setBusy(null);
    }
    // iOS gives focus back to the tapped button as its sheet closes (Apple's and Google's alike); Android's picker
    // doesn't, so ours is given it.
    if (outcome === "cancelled" && provider === "google" && Platform.OS === "android") focusOn(googleRef);
    const saidElsewhere = onSettled?.(tap, outcome, message) === true;
    if (message !== undefined && !saidElsewhere) setFailure({ message, formSubmits: latestFormSubmits.current });
  }

  const onGoogleLayout = (event: LayoutChangeEvent) => setGoogleHeight(event.nativeEvent.layout.height);
  const height = Math.max(large ? PROVIDER_BUTTON_LARGE_HEIGHT : TARGET_MIN, providers.includes("google") ? googleHeight : 0);
  return (
    <View style={placement === "screen" ? styles.onScreen : null}>
      <View style={styles.buttons}>
        {providers.includes("apple") ? (
          <AppleAuthentication.AppleAuthenticationButton
            testID="apple-button"
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
            buttonStyle={lightPalette ? AppleAuthentication.AppleAuthenticationButtonStyle.BLACK : AppleAuthentication.AppleAuthenticationButtonStyle.WHITE}
            cornerRadius={radius.control}
            style={{ width: "100%", height }}
            accessibilityState={{ busy: busy !== null }}
            onPress={() => void start("apple")}
          />
        ) : null}
        {providers.includes("google") ? (
          <GoogleButton
            ref={googleRef}
            scheme={lightPalette ? "light" : "dark"}
            busy={busy !== null}
            onPress={() => void start("google")}
            onLayout={onGoogleLayout}
          />
        ) : null}
      </View>
      <View testID="provider-status" accessibilityLiveRegion="polite" style={status ? styles.line : null}>
        {status ? (
          <View style={styles.statusRow}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <ActivityIndicator size="small" color={palette.muted} />
            </View>
            <AppText variant="bodyS" tone="muted" style={styles.statusText}>
              {status}
            </AppText>
          </View>
        ) : null}
      </View>
      <View style={error ? styles.line : null}>
        {error ? (
          <AppText variant="bodyS" tone="danger" accessibilityRole="alert">
            {error}
          </AppText>
        ) : null}
      </View>
      <View style={styles.line}>
        {placement === "screen" ? (
          <AppText variant="bodyS" tone="muted">
            {providerNote(providers)}
          </AppText>
        ) : (
          <LegalNote lead={providerLegalLead(providers)} />
        )}
      </View>
      <OrDivider />
    </View>
  );
}

/** "or" between two decorative lines: between the provider buttons and the email form (or the prompt's Sign in). */
export function OrDivider() {
  const palette = usePalette();
  return (
    <View style={styles.divider}>
      <View
        style={[styles.rule, { backgroundColor: palette.surfaceBorder }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
      <AppText variant="metaS" tone="muted">
        or
      </AppText>
      <View
        style={[styles.rule, { backgroundColor: palette.surfaceBorder }]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // In Screen's column (16 apart): 24 under the intro, and 24 from the divider to the form.
  onScreen: { marginVertical: space(1) },
  buttons: { rowGap: space(1.5) },
  line: { marginTop: space(1.5) },
  statusRow: { flexDirection: "row", alignItems: "center", columnGap: space(1) },
  statusText: { flexShrink: 1 },
  divider: { flexDirection: "row", alignItems: "center", columnGap: space(2), marginTop: space(3) },
  rule: { flex: 1, height: 1 },
});
