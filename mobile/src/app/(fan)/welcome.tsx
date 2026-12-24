import { useRouter } from "expo-router";
import { useAuth } from "~/auth/AuthProvider";
import { Waiting } from "~/ui/Waiting";
import { WelcomeActions, WelcomePage } from "~/ui/WelcomePage";

/**
 * App v8's A1 Welcome: where a signed-out fan lands (the opening fades onto it), and the only way on: Log in (A3)
 * or Sign up (A2). Once an account is in, the fan layout swaps it for the map (src/app/(fan)/_layout.tsx).
 */
export default function WelcomeScreen() {
  const router = useRouter();
  const { state } = useAuth();
  // Not known yet whether anyone's signed in (a launch, its opening tapped away): never Log in to someone who is.
  if (state.status === "loading") return <Waiting />;
  return (
    <WelcomePage
      actions={
        <WelcomeActions
          onLogIn={() => router.push("/account/sign-in")}
          onSignUp={() => router.push("/account/sign-up")}
        />
      }
    />
  );
}
