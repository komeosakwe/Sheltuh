import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { Platform } from "react-native";
import { INSTRUMENT_SANS_OFL } from "~/legal/instrument-sans-ofl";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";
import { versionLine } from "~/ui/version";

/**
 * The fonts' licence, as the SIL Open Font License asks for when a font is bundled with software, and the app's
 * version (app.config.ts), for support.
 */
export default function AcknowledgementsScreen() {
  const router = useRouter();
  const version = versionLine(Constants.expoConfig, Platform.OS);
  return (
    <>
      <AppHeader
        title="Acknowledgements"
        back={{ label: "Back", onPress: () => (router.canGoBack() ? router.back() : router.replace("/")) }}
      />
      <Screen>
        {version ? (
          <AppText variant="bodyS" tone="muted" selectable>
            {version}
          </AppText>
        ) : null}
        <AppText variant="heading" accessibilityRole="header">
          Instrument Sans
        </AppText>
        <AppText tone="muted">The app’s typeface, used under the SIL Open Font License 1.1:</AppText>
        <AppText variant="bodyS" selectable>
          {INSTRUMENT_SANS_OFL}
        </AppText>
      </Screen>
    </>
  );
}
