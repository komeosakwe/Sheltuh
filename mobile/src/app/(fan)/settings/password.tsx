import { useRouter } from "expo-router";
import { useAuth } from "~/auth/AuthProvider";
import { ResetPasswordForm } from "~/auth/ResetPasswordForm";
import { AccountScreen } from "~/fan/member/AccountScreen";

/**
 * Change password, from Account (App v8 F5): the emailed-code reset (A4 to A6), already filled in with the account's
 * address. Setting a new password signs every device out, this one too, so it ends at the sign-in screen, which says so.
 */
export default function ChangePasswordRoute() {
  const router = useRouter();
  const { state } = useAuth();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/settings/account"));
  return (
    <AccountScreen title="Change your password" subtitle="We’ll email you a code. You’ll sign in again after." stayWhileSignedIn onBack={back}>
      <ResetPasswordForm
        initialEmail={state.status === "signed-in" ? state.email : undefined}
        onBack={back}
        onDone={() => router.replace({ pathname: "/account/sign-in", params: { reset: "1" } })}
      />
    </AccountScreen>
  );
}
