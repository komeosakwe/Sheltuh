import "~/polyfills/crypto";
import { useFonts } from "expo-font";
import * as SplashScreen from "expo-splash-screen";
import { useCallback, useEffect, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { UpdateScreen } from "~/app-update/UpdateScreen";
import { useUpdateRequired } from "~/app-update/update-required";
import { AuthProvider, useAuth, type AuthState } from "~/auth/AuthProvider";
import { useStripeRedirects } from "~/fan/checkout/stripe-redirect";
import { useSiteLinks } from "~/fan/site-link";
import { FONT_FILES } from "~/theme/fonts";
import { usePalette } from "~/theme/palette";
import { AppHeader } from "~/ui/AppHeader";
import { Opening, type OpeningMode } from "~/ui/Opening";
import { Screen } from "~/ui/Screen";
import { StateMessage } from "~/ui/StateMessage";
import { Waiting } from "~/ui/Waiting";

// The static splash stays up until the opening page is on screen to take over from it (src/ui/Opening.tsx). It
// rejects only when there's no native splash (the web, a test): nothing to keep up then.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

/** The app opens on the fan side ("/": Scene, or A1 Welcome until a fan signs in), whatever the door's sign-in. */
export const unstable_settings = { anchor: "(fan)" };

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  // A sheltuh.com.au page a link brought that the app doesn't show (src/app/+native-intent.tsx).
  useSiteLinks();
  // Stripe's return from a bank's page (3-D Secure), handed to Stripe whatever screen is up (+native-intent.tsx keeps
  // the router off it).
  useStripeRedirects();
  // The opening page (the Ü winks, then A1 Welcome or the map), once per cold start, over the app as it loads underneath.
  const [intro, setIntro] = useState(true);
  const introDone = useCallback(() => setIntro(false), []);
  // The app underneath has rendered (Routes' first effect, after all its screens'): the opening's clock can start.
  const [appReady, setAppReady] = useState(false);
  const routesReady = useCallback(() => setAppReady(true), []);
  // The server no longer answers this version: nothing but the way to the store.
  const update = useUpdateRequired();
  const fontsReady = fontsLoaded || Boolean(fontError);
  return (
    // Gesture Handler's root: the map home's sheet drags on the UI thread (src/fan/map/FeedSheet.tsx).
    <GestureHandlerRootView style={rootStyle}>
      <SafeAreaProvider>
        {/* Fan screens are black and the door's header is black: light text in the status bar everywhere. */}
        <StatusBar style="light" />
        <AuthProvider>
          {update && fontsReady ? (
            <UpdateScreen storeUrl={update.storeUrl} />
          ) : (
            <>
              {fontsReady ? <Routes onReady={routesReady} /> : <Waiting />}
              {intro ? <OpeningFor fontsReady={fontsReady} appReady={appReady} onDone={introDone} /> : null}
            </>
          )}
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const rootStyle = { flex: 1 } as const;

/** Who the opening is for: signed out, it ends on A1 Welcome; signed in, on the map; null while the sign-in is read. */
export function openingMode(status: AuthState["status"]): OpeningMode | null {
  if (status === "loading") return null;
  return status === "signed-out" ? "welcome" : "returning";
}

function OpeningFor(props: { fontsReady: boolean; appReady: boolean; onDone: () => void }) {
  const { state } = useAuth();
  return <Opening {...props} mode={openingMode(state.status)} />;
}

/**
 * The fan side waits on a fan's own sign-in (its layout), never the door's: only the (host) group does (its own
 * layout). A build without its public env can do nothing, and says so.
 */
function Routes({ onReady }: { onReady: () => void }) {
  const { state } = useAuth();
  const palette = usePalette();
  useEffect(onReady, [onReady]);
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
