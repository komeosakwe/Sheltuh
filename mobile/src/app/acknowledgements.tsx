import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { INSTRUMENT_SANS_OFL } from "~/legal/instrument-sans-ofl";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";

/**
 * The fonts' licence, as the SIL Open Font License asks for when a font is bundled with software, and the app's
 * version (app.config.ts), for support.
 */
export default function AcknowledgementsScreen() {
  const router = useRouter();
  const version = Constants.expoConfig?.version;
  return (
    <>
      <AppHeader
        title="Acknowledgements"
        back={{ label: "Back", onPress: () => (router.canGoBack() ? router.back() : router.replace("/")) }}
      />
      <Screen>
        <AppText variant="heading" accessibilityRole="header">
          Instrument Sans
        </AppText>
        <AppText tone="muted">The app’s typeface, used under the SIL Open Font License 1.1:</AppText>
        <AppText variant="bodyS" selectable>
          {INSTRUMENT_SANS_OFL}
        </AppText>
        {version ? (
          <AppText variant="bodyS" tone="muted">
            {`Version ${version}`}
          </AppText>
        ) : null}
      </Screen>
    </>
  );
}
