import { Stack, useRouter } from "expo-router";
import { useAuth } from "~/auth/AuthProvider";
import { OfflineSession } from "~/auth/OfflineSession";
import { usePalette } from "~/theme/palette";
import { Waiting } from "~/ui/Waiting";

/**
 * The door's side (Me → Door check-in): the auth gate the whole app used to sit behind. Signed in: the door.
 * Signed out: sign in and reset. A stored session that couldn't be refreshed offline: a retry, with a way back to
 * Me (the fan side never waits on it). Each guard says where it sends you, so a signed-out tap on the door lands on
 * sign-in, signing in lands on the door, and signing out lands back on sign-in (with its notices).
 */
export default function HostLayout() {
  const router = useRouter();
  const { state } = useAuth();
  const palette = usePalette();
  if (state.status === "loading") return <Waiting />;
  if (state.status === "offline") return <OfflineSession onBack={() => (router.canGoBack() ? router.back() : router.replace("/me"))} />;
  const signedIn = state.status === "signed-in";
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.background } }}>
      <Stack.Protected guard={signedIn} redirectTo="/sign-in">
        <Stack.Screen name="door" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn} redirectTo="/door">
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="reset-password" />
      </Stack.Protected>
    </Stack>
  );
}
