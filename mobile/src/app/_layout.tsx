import "~/polyfills/crypto";
import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "~/auth/AuthProvider";
import { OfflineSession } from "~/auth/OfflineSession";
import { FONT_FILES } from "~/theme/fonts";
import { usePalette } from "~/theme/palette";
import { brand } from "~/theme/tokens";

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts(FONT_FILES);
  return (
    <SafeAreaProvider>
      {/* The header is black on every screen. */}
      <StatusBar style="light" />
      <AuthProvider>{fontsLoaded || fontError ? <Routes /> : <Waiting />}</AuthProvider>
    </SafeAreaProvider>
  );
}

function Waiting() {
  return (
    <View style={styles.waiting} accessibilityLabel="Loading" accessible>
      <ActivityIndicator color={brand.paper} />
    </View>
  );
}

/**
 * Signed in: the door. Signed out: sign in and reset. Offline with a stored session: a retry. About and legal
 * (/acknowledgements) either way. Expo Router swaps the stacks when the state changes, so signing out (or a
 * session ending) lands on sign-in.
 */
function Routes() {
  const { state } = useAuth();
  const palette = usePalette();
  if (state.status === "loading") return <Waiting />;
  // A stored session that couldn't be refreshed offline: a retry, not sign-in.
  if (state.status === "offline") return <OfflineSession />;
  const signedIn = state.status === "signed-in";
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: palette.background } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="door" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" />
        <Stack.Screen name="reset-password" />
      </Stack.Protected>
      <Stack.Screen name="index" />
      <Stack.Screen name="acknowledgements" />
    </Stack>
  );
}

const styles = StyleSheet.create({
  waiting: { flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: brand.ink },
});
