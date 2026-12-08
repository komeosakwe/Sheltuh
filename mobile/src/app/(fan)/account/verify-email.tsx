import { useLocalSearchParams, useRouter } from "expo-router";
import { VerifyEmailForm } from "~/auth/VerifyEmailForm";
import { AccountScreen } from "~/fan/member/AccountScreen";

/**
 * Confirming a new account's email with its emailed code, which signs it in (then back to where the fan was).
 * `confirming=1`: a signed-in account whose email isn't confirmed yet (Saved's or Post's "Send code"): the screen
 * stays while signed in, and goes back once the code is accepted.
 */
export default function FanVerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string; confirming?: string }>();
  const email = typeof params.email === "string" ? params.email : "";
  const confirming = params.confirming === "1";
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <AccountScreen title="Confirm your email" stayWhileSignedIn={confirming}>
      {confirming ? (
        <VerifyEmailForm initialEmail={email} onBack={back} onConfirmed={back} backLabel="Not now" />
      ) : (
        <VerifyEmailForm initialEmail={email} onBack={() => router.dismissTo("/account/sign-in")} />
      )}
    </AccountScreen>
  );
}
