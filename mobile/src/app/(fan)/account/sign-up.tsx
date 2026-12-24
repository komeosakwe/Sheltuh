import { useRouter } from "expo-router";
import { useState } from "react";
import { ProviderButtons } from "~/auth/ProviderButtons";
import { SignUpForm } from "~/auth/SignUpForm";
import { useOfferedProviders } from "~/auth/useOfferedProviders";
import { AccountScreen } from "~/fan/member/AccountScreen";
import { AppText } from "~/ui/AppText";
import { TextLink } from "~/ui/TextLink";

/**
 * Creating a Sheltüh account in the app: Continue with Apple or Google when this phone offers them (no emailed code:
 * the provider has checked the email, so the account screens close as for a sign-in; docs/design/app-fan-b1.md
 * §6.11), or the web's sign-up: email, password, then the emailed code.
 */
export default function FanSignUpScreen() {
  const router = useRouter();
  const providers = useOfferedProviders();
  // Each email sign-up clears the provider buttons' error: only the newest failure shows.
  const [formSubmits, setFormSubmits] = useState(0);
  return (
    <AccountScreen
      title="Create your account"
      subtitle="One account for tickets, saves and who’s going."
      footer={
        <>
          <AppText variant="fBodyS" tone="muted">
            Already on Sheltüh?
          </AppText>
          <TextLink label="Log in" variant="fBodySStrong" onPress={() => router.dismissTo("/account/sign-in")} />
        </>
      }
    >
      <ProviderButtons providers={providers} placement="screen" formSubmits={formSubmits} />
      <SignUpForm
        onSubmit={() => setFormSubmits((count) => count + 1)}
        onCodeSent={(email) => router.push({ pathname: "/account/verify-email", params: { email, sent: "1" } })}
      />
    </AccountScreen>
  );
}
