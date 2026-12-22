import { useRouter } from "expo-router";
import { WelcomeActions, WelcomePage } from "~/ui/WelcomePage";

/**
 * App v8's A1 Welcome: where a signed-out fan lands (the opening fades onto it), and the only way on: Log in (A3)
 * or Sign up (A2), with About and legal (account deletion too) in reach. Once an account is in, the fan layout swaps it for the map (src/app/(fan)/_layout.tsx).
 */
export default function WelcomeScreen() {
  const router = useRouter();
  return (
    <WelcomePage
      actions={
        <WelcomeActions
          onLogIn={() => router.push("/account/sign-in")}
          onSignUp={() => router.push("/account/sign-up")}
          onAbout={() => router.push("/acknowledgements")}
        />
      }
    />
  );
}
