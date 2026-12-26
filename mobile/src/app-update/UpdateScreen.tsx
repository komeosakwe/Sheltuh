import * as SplashScreen from "expo-splash-screen";
import { useEffect } from "react";
import { Alert, Linking, Platform } from "react-native";
import { ResultScreen } from "~/ui/ResultScreen";

export const UPDATE_TITLE = "Time for an update";
export const UPDATE_BODY = "This version of Sheltüh is too old to work. Update it to keep going. Your tickets are in your emails too.";
export const STORE_FAILED = { title: "Couldn’t open the store", ios: "Open the App Store and search for Sheltüh.", android: "Open Google Play and search for Sheltüh." } as const;

/** Google Play's listing for the app (app.config.ts APP_ID), and a search in the App Store, whose link has a number only Apple gives. */
const FALLBACK = {
  ios: "itms-apps://itunes.apple.com/search?media=software&term=sheltuh",
  android: "https://play.google.com/store/apps/details?id=au.com.sheltuh.app",
} as const;

/** "Please update": the whole app, with one way on, the store (App v8's result screen). */
export function UpdateScreen({ storeUrl }: { storeUrl: string | null }) {
  const os = Platform.OS === "ios" ? "ios" : "android";
  // The opening page that puts the static splash away isn't shown now.
  useEffect(() => void SplashScreen.hideAsync().catch(() => undefined), []);
  const openStore = () => {
    Linking.openURL(storeUrl ?? FALLBACK[os]).catch(() => Alert.alert(STORE_FAILED.title, STORE_FAILED[os]));
  };
  return <ResultScreen title={UPDATE_TITLE} body={UPDATE_BODY} action={{ label: os === "ios" ? "Open the App Store" : "Open Google Play", onPress: openStore }} />;
}
