import { useRouter } from "expo-router";
import { useState } from "react";
import { AccessibilityInfo, Linking } from "react-native";
import { useAuth } from "~/auth/AuthProvider";
import { MenuRow, MenuRows } from "~/fan/MenuRow";
import { SUPPORT_EMAIL } from "~/shared";
import { AppText } from "~/ui/AppText";
import { NO_MAIL_APP } from "./HelpScreen";
import { SettingsScreen } from "./SettingsScreen";

/** The email that asks support to change the account's address: neither the app nor the website can yet. */
export const CHANGE_EMAIL_HREF = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Change my email")}`;

/** Account (App v8 F5): the email it signs in with, its password, and deleting it. */
export function AccountPage() {
  const router = useRouter();
  const { state } = useAuth();
  const [failed, setFailed] = useState(false);
  const changeEmail = () => {
    setFailed(false);
    Linking.openURL(CHANGE_EMAIL_HREF).catch(() => {
      setFailed(true);
      AccessibilityInfo.announceForAccessibility(NO_MAIL_APP);
    });
  };
  return (
    <SettingsScreen title="Account">
      <MenuRows>
        <MenuRow
          title="Email"
          icon="mail"
          badge={state.status === "signed-in" ? state.email : undefined}
          hint="To change it, writes an email to Sheltüh"
          onPress={changeEmail}
        />
        <MenuRow title="Change password" icon="privacy" onPress={() => router.push("/settings/password")} />
        <MenuRow title="Delete account" icon="account" onPress={() => router.push("/delete-account")} />
      </MenuRows>
      {failed ? (
        <AppText variant="fBodyS" tone="danger" selectable>
          {NO_MAIL_APP}
        </AppText>
      ) : null}
    </SettingsScreen>
  );
}
