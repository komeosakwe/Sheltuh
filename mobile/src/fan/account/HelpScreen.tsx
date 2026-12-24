import { useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Linking } from "react-native";
import { MenuRow, MenuRows } from "~/fan/MenuRow";
import { useOpenLink } from "~/fan/open-link";
import { SUPPORT_EMAIL } from "~/shared";
import { AppText } from "~/ui/AppText";
import { siteUrl } from "~/ui/legal";
import { SettingsScreen } from "./SettingsScreen";

/** No email app on the phone (or it wouldn't open): the address, to write to another way. */
export const NO_MAIL_APP = `Couldn’t open your email app. Write to ${SUPPORT_EMAIL}.`;

/** Help (App v8 F8): the website's help, an email to a person, and the legal pages. */
export function HelpScreen() {
  const router = useRouter();
  const { open, error } = useOpenLink();
  const [mailFailed, setMailFailed] = useState(false);
  const email = () => {
    setMailFailed(false);
    Linking.openURL(`mailto:${SUPPORT_EMAIL}`).catch(() => {
      setMailFailed(true);
      AccessibilityInfo.announceForAccessibility(NO_MAIL_APP);
    });
  };
  const failed = mailFailed ? NO_MAIL_APP : error;
  return (
    <SettingsScreen title="Help">
      <MenuRows>
        <MenuRow title="Questions people ask" icon="help" hint="Opens in the app" onPress={() => open(siteUrl("/help"))} />
        <MenuRow title="Contact Sheltüh" icon="mail" onPress={email} />
        <MenuRow title="Terms and privacy policy" icon="privacy" onPress={() => router.push("/acknowledgements")} />
      </MenuRows>
      {failed ? (
        <AppText variant="fBodyS" tone="danger" selectable>
          {failed}
        </AppText>
      ) : null}
    </SettingsScreen>
  );
}
