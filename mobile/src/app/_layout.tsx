import "~/polyfills/crypto";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "~/auth/AuthProvider";
import { useSiteLinks } from "~/fan/site-link";
import { FONT_FILES } from "~/theme/fonts";
import { usePalette } from "~/theme/palette";
import { AppHeader } from "~/ui/AppHeader";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { Waiting } from "~/ui/Waiting";

/** The app opens on Scene ("/"), whatever the door's sign-in. */
export const unstable_settings = { anchor: "(fan)" };

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  // A sheltuh.com.au page a link brought that the app doesn't show (src/app/+native-intent.tsx).
  useSiteLinks();
  return (
    <SafeAreaProvider>
      {/* Fan screens are black and the door's header is black: light text in the status bar everywhere. */}
      <StatusBar style="light" />
      <AuthProvider>{fontsLoaded || fontError ? <Routes /> : <Waiting />}</AuthProvider>
    </SafeAreaProvider>
  );
}

/**
 * The fan side (Scene, Search, Me, events) never waits on the door's sign-in: only the (host) group does (its own
 * layout). A build without its public env can do nothing, and says so.
 */
function Routes() {
  const { state } = useAuth();
  const palette = usePalette();
  if (state.status === "unconfigured") {
    return (
      <>
        <AppHeader title="Sheltüh" />
        <Screen>
          <StateMessage alert title="This build isn’t set up" body={state.problems.join(" ")} />
        </Screen>
      </>
    );
  }
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.background } }}>
      <Stack.Screen name="(fan)" />
      <Stack.Screen name="(host)" />
      <Stack.Screen name="acknowledgements" />
    </Stack>
  );
}
