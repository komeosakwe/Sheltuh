import { useLocalSearchParams, useRouter } from "expo-router";
import { CLEANUP_FAILED_MESSAGE, RESET_SESSION_KEPT_MESSAGE, useAuth } from "~/auth/AuthProvider";
import { SignInForm } from "~/auth/SignInForm";
import { AccountScreen } from "~/fan/member/AccountScreen";
import { AppText } from "~/ui/AppText";
import { TextLink } from "~/ui/TextLink";

/**
 * A fan's sign-in (the same Sheltüh account as on the web; email only): from the Save or Follow prompt, or Me.
 * Signing in goes back to where the fan came from. Not the door's `/sign-in`, whose guard sends a signed-in account
 * to the door; never a link's target (src/fan/deep-link.ts).
 */
export default function FanSignInScreen() {
  const router = useRouter();
  const { reset } = useLocalSearchParams<{ reset?: string }>();
  const { state } = useAuth();
  const cleanupFailed = state.status === "signed-out" && state.cleanupFailed === true;
  const resetSessionKept = state.status === "signed-out" && state.resetSessionKept === true;
  return (
    <AccountScreen title="Sign in">
      <AppText tone="muted">Save events and follow hosts with your Sheltüh account.</AppText>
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
        onForgotPassword={() => router.push("/account/reset-password")}
        onConfirmEmail={(email) => router.push({ pathname: "/account/verify-email", params: { email } })}
      />
      <TextLink label="New to Sheltüh? Create an account" onPress={() => router.push("/account/sign-up")} />
    </AccountScreen>
  );
}
