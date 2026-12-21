import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { CLEANUP_FAILED_MESSAGE, RESET_SESSION_KEPT_MESSAGE, useAuth } from "~/auth/AuthProvider";
import { ProviderButtons } from "~/auth/ProviderButtons";
import { SignInForm } from "~/auth/SignInForm";
import { useOfferedProviders } from "~/auth/useOfferedProviders";
import { AccountScreen } from "~/fan/member/AccountScreen";
import { AppText } from "~/ui/AppText";
import { TextLink } from "~/ui/TextLink";

/**
 * A fan's sign-in (the same Sheltüh account as on the web): Continue with Apple or Google when this phone offers
 * them (docs/design/app-fan-b1.md §6.10), then email and password; from the Save or Follow prompt, or Me. Signing in,
 * either way, goes back to where the fan came from and does what the prompt was opened for. Not the door's
 * `/sign-in`, whose guard sends a signed-in account to the door; never a link's target (src/fan/deep-link.ts).
 */
export default function FanSignInScreen() {
  const router = useRouter();
  const { reset } = useLocalSearchParams<{ reset?: string }>();
  const { state } = useAuth();
  const providers = useOfferedProviders();
  // Each email sign-in clears the provider buttons' error: only the newest failure shows.
  const [formSubmits, setFormSubmits] = useState(0);
  const cleanupFailed = state.status === "signed-out" && state.cleanupFailed === true;
  const resetSessionKept = state.status === "signed-out" && state.resetSessionKept === true;
  return (
    <AccountScreen
      title="Welcome back"
      subtitle="Log in to see your tickets and saves."
      footer={
        <>
          <AppText variant="fBodyS" tone="muted">
            New here?
          </AppText>
          <TextLink label="Create an account" onPress={() => router.push("/account/sign-up")} />
        </>
      }
    >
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
      <ProviderButtons providers={providers} placement="screen" formSubmits={formSubmits} />
      <SignInForm
        fanLogIn
        providers={providers}
        onSubmit={() => setFormSubmits((count) => count + 1)}
        notice={reset === "1" ? "Your password has been changed. Sign in with your new password." : undefined}
        onForgotPassword={() => router.push("/account/reset-password")}
        onConfirmEmail={(email) => router.push({ pathname: "/account/verify-email", params: { email } })}
      />
    </AccountScreen>
  );
}
