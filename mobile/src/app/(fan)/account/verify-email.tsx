import { useLocalSearchParams, useRouter } from "expo-router";
import { VerifyEmailForm } from "~/auth/VerifyEmailForm";
import { AccountScreen } from "~/fan/member/AccountScreen";

/** Confirming a new account's email with its emailed code, which signs it in (then back to where the fan was). */
export default function FanVerifyEmailScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ email?: string }>();
  const email = typeof params.email === "string" ? params.email : "";
  return (
    <AccountScreen title="Confirm your email">
      <VerifyEmailForm initialEmail={email} onBack={() => router.dismissTo("/account/sign-in")} />
    </AccountScreen>
  );
}
