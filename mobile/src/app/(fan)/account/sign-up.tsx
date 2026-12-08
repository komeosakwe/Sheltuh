import { useRouter } from "expo-router";
import { SignUpForm } from "~/auth/SignUpForm";
import { AccountScreen } from "~/fan/member/AccountScreen";

/** Creating a Sheltüh account in the app (the web's sign-up: email, password, then the emailed code). */
export default function FanSignUpScreen() {
  const router = useRouter();
  return (
    <AccountScreen title="Create an account">
      <SignUpForm
        onCodeSent={(email) => router.push({ pathname: "/account/verify-email", params: { email, sent: "1" } })}
        onSignIn={() => router.dismissTo("/account/sign-in")}
      />
    </AccountScreen>
  );
}
