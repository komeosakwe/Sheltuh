import { StyleSheet, View } from "react-native";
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
        <TextLink label="Terms of Use" hint="Opens in your browser" onPress={() => openSitePage(termsUrl())} />
        <AppText variant="bodyS" tone="muted">
          and
        </AppText>
        <TextLink label="Privacy Policy" hint="Opens in your browser" onPress={() => openSitePage(privacyUrl())} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { rowGap: 0 },
  links: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: space(1) },
});
