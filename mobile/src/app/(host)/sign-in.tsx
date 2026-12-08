import { useLocalSearchParams, useRouter } from "expo-router";
import { CLEANUP_FAILED_MESSAGE, RESET_SESSION_KEPT_MESSAGE, useAuth } from "~/auth/AuthProvider";
import { SignInForm } from "~/auth/SignInForm";
import { AppHeader } from "~/ui/AppHeader";
import { Screen } from "~/ui/Screen";
import { AppText } from "~/ui/AppText";
import { TextLink } from "~/ui/TextLink";

export default function SignInScreen() {
  const router = useRouter();
  const { reset } = useLocalSearchParams<{ reset?: string }>();
  const { state } = useAuth();
  const backToMe = () => (router.canGoBack() ? router.back() : router.replace("/me"));
  // A sign-out (or an ended session) whose storage wipe failed: said here, where the app lands.
  const cleanupFailed = state.status === "signed-out" && state.cleanupFailed === true;
  // A reset whose code's session Supabase didn't end.
  const resetSessionKept = state.status === "signed-out" && state.resetSessionKept === true;
  return (
    <>
      <AppHeader title="Sign in" back={{ label: "Me", onPress: backToMe }} />
      <Screen>
        <AppText variant="title">Door check-in</AppText>
        <AppText tone="muted">Sign in with your Sheltüh organiser account to check people in at your event.</AppText>
        {cleanupFailed ? (
          <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
            {CLEANUP_FAILED_MESSAGE}
          </AppText>
        ) : null}
        {resetSessionKept ? (
          <AppText tone="danger" variant="bodyS" accessibilityRole="alert">
            {RESET_SESSION_KEPT_MESSAGE}
          </AppText>
        ) : null}
        <SignInForm
          notice={reset === "1" ? "Your password has been changed. Sign in with your new password." : undefined}
          onForgotPassword={() => router.push("/reset-password")}
        />
        <TextLink label="About and legal" onPress={() => router.push("/acknowledgements")} />
      </Screen>
    </>
  );
}
