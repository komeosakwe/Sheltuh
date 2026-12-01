import { useRouter } from "expo-router";
import { INSTRUMENT_SANS_OFL } from "~/legal/instrument-sans-ofl";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { Screen } from "~/ui/Screen";

/** The fonts' licence, as the SIL Open Font License asks for when a font is bundled with software. */
export default function AcknowledgementsScreen() {
  const router = useRouter();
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
      </Screen>
    </>
  );
}
