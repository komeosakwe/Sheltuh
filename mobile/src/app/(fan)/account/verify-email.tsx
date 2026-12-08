import { useLocalSearchParams, useRouter } from "expo-router";
import { VerifyEmailForm } from "~/auth/VerifyEmailForm";
import { AccountScreen } from "~/fan/member/AccountScreen";
import { CONFIRMED_AND_SIGNED_IN_ANNOUNCEMENT, EMAIL_CONFIRMED_ANNOUNCEMENT } from "~/fan/member/leave-account";
import { announceQueued } from "~/ui/announce";

/**
 * Confirming a new account's email with its emailed code, which signs it in (then back to where the fan was).
 * `sent=1`: sign-up has just emailed the code (from sign-in's "Enter your code", it may be an older one).
 * `confirming=1`: a signed-in account whose email isn't confirmed yet (Saved's or Post's "Send code"): the screen
 * stays while signed in, and goes back once the code is accepted, saying "Email confirmed.". Otherwise the accepted
 * code signs the account in, and the account screens close saying so.
 */
export default function FanVerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string; confirming?: string; sent?: string }>();
  const email = typeof params.email === "string" ? params.email : "";
  const confirming = params.confirming === "1";
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  const confirmed = () => {
    back();
    announceQueued(EMAIL_CONFIRMED_ANNOUNCEMENT);
  };
  return (
    <AccountScreen title="Confirm your email" stayWhileSignedIn={confirming} signedInAnnouncement={CONFIRMED_AND_SIGNED_IN_ANNOUNCEMENT}>
      {confirming ? (
        <VerifyEmailForm initialEmail={email} onBack={back} onConfirmed={confirmed} backLabel="Not now" codeJustSent />
      ) : (
        <VerifyEmailForm initialEmail={email} codeJustSent={params.sent === "1"} onBack={() => router.dismissTo("/account/sign-in")} />
      )}
    </AccountScreen>
  );
}
