import { useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Linking, View } from "react-native";
import { MenuRow } from "~/fan/MenuRow";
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
      <View>
        <MenuRow title="Help centre" detail="Tickets, refunds and your account" onPress={() => open(siteUrl("/help"))} />
        <MenuRow title="Email us" detail={SUPPORT_EMAIL} onPress={email} />
        <MenuRow title="About and legal" onPress={() => router.push("/acknowledgements")} last />
      </View>
      {failed ? (
        <AppText variant="fBodyS" tone="danger" selectable>
          {failed}
        </AppText>
      ) : null}
    </SettingsScreen>
  );
}
