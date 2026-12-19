import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { Platform, View } from "react-native";
import { IBM_PLEX_MONO_OFL } from "~/legal/ibm-plex-mono-ofl";
import { INSTRUMENT_SANS_OFL } from "~/legal/instrument-sans-ofl";
import { AppHeader } from "~/ui/AppHeader";
import { AppText } from "~/ui/AppText";
import { openSitePage, privacyUrl, siteUrl, termsUrl } from "~/ui/legal";
import { Screen } from "~/ui/Screen";
import { TextLink } from "~/ui/TextLink";
import { versionLine } from "~/ui/version";

/** The site's pages, reachable signed in or out (App Store guideline 5.1.1: the privacy policy and deletion). */
const PAGES = [
  { label: "Privacy policy", url: privacyUrl },
  { label: "Terms", url: termsUrl },
  { label: "Help", url: () => siteUrl("/help") },
  { label: "Delete your account", url: () => siteUrl("/account/delete") },
] as const;

/**
 * About and legal: the app's version (app.config.ts), for support; the privacy policy, terms, help and account
 * deletion on sheltuh.com.au; and the fonts' licence, as the SIL Open Font License asks for when a font is
 * bundled with software. (The route keeps its old name, /acknowledgements.)
 */
export default function AboutScreen() {
  const router = useRouter();
  const version = versionLine(Constants.expoConfig, Platform.OS);
  return (
    <>
      <AppHeader
        title="About and legal"
        back={{ label: "Back", onPress: () => (router.canGoBack() ? router.back() : router.replace("/")) }}
      />
      <Screen>
        {version ? (
          <AppText variant="bodyS" tone="muted" selectable>
            {version}
          </AppText>
        ) : null}
        <View>
          {PAGES.map((page) => (
            <TextLink
              key={page.label}
              label={page.label}
              hint="Opens in your browser"
              variant="body"
              onPress={() => openSitePage(page.url())}
            />
          ))}
        </View>
        <AppText variant="heading" accessibilityRole="header">
          Acknowledgements
        </AppText>
        <AppText variant="subheading" accessibilityRole="header">
          Instrument Sans
        </AppText>
        <AppText tone="muted">The app’s typeface, used under the SIL Open Font License 1.1:</AppText>
        <AppText variant="bodyS" selectable>
          {INSTRUMENT_SANS_OFL}
        </AppText>
        <AppText variant="subheading" accessibilityRole="header">
          IBM Plex Mono
        </AppText>
        <AppText tone="muted">The app’s typeface for dates, places and prices, used under the SIL Open Font License 1.1:</AppText>
        <AppText variant="bodyS" selectable>
          {IBM_PLEX_MONO_OFL}
        </AppText>
      </Screen>
    </>
  );
}
