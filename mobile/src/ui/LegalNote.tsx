import { StyleSheet, Text, View } from "react-native";
import { space } from "~/theme/tokens";
import { AppText } from "./AppText";
import { openSitePage, privacyUrl, termsUrl } from "./legal";
import { TextLink } from "./TextLink";

/**
 * The privacy line under a form that collects personal details (the web's LegalNote; Privacy Act APP 5): where
 * to read how they're handled. Each link opens the page on sheltuh.com.au.
 */
export function LegalNote({ lead = "By continuing you agree to Sheltüh’s" }: { lead?: string }) {
  return (
    <View style={styles.row}>
      <AppText variant="bodyS" tone="muted">
        {lead}
      </AppText>
      <View style={styles.links}>
        <TextLink label="Terms of Use" hint="Opens a web page in the app" onPress={() => openSitePage(termsUrl())} />
        <AppText variant="bodyS" tone="muted">
          and
        </AppText>
        <TextLink label="Privacy Policy" hint="Opens a web page in the app" onPress={() => openSitePage(privacyUrl())} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { rowGap: 0 },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space(1) },
  // The line's colour (inherited), underlined.
  legalLink: { textDecorationLine: "underline" },
});

/**
 * App v8 A2's line over Create account: "By signing up you agree to the Terms and Privacy Policy.", in Body/S, muted,
 * the two links in the line's own grey as A2 draws them, but underlined: A2 marks them no other way, and a link in a
 * line of text needs a cue besides colour (WCAG 1.4.1), so the underline stays. Each opens the page on sheltuh.com.au (Privacy Act APP 5: reachable from the form).
 */
export function LegalLine({ lead = "By signing up you agree to the" }: { lead?: string }) {
  return (
    <AppText variant="fBodyS" tone="muted">
      {`${lead} `}
      <Text
        accessibilityRole="link"
        accessibilityLabel="Terms of Use"
        accessibilityHint="Opens a web page in the app"
        onPress={() => openSitePage(termsUrl())}
        style={styles.legalLink}
      >
        Terms
      </Text>
      {" and "}
      <Text
        accessibilityRole="link"
        accessibilityLabel="Privacy Policy"
        accessibilityHint="Opens a web page in the app"
        onPress={() => openSitePage(privacyUrl())}
        style={styles.legalLink}
      >
        Privacy Policy
      </Text>
      .
    </AppText>
  );
}
