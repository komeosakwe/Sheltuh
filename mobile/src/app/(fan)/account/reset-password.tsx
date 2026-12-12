import { useRouter } from "expo-router";
import { ResetPasswordForm } from "~/auth/ResetPasswordForm";
import { AccountScreen } from "~/fan/member/AccountScreen";

/** A fan's password reset by emailed code (the door's form); done, back to the fan sign-in with a notice. */
export default function FanResetPasswordScreen() {
  const router = useRouter();
  const back = () => router.dismissTo("/account/sign-in");
  return (
    <AccountScreen title="Reset your password" onBack={back}>
      <ResetPasswordForm onBack={back} onDone={() => router.dismissTo({ pathname: "/account/sign-in", params: { reset: "1" } })} />
    </AccountScreen>
  );
}
