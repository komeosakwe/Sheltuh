import { useRouter } from "expo-router";
import { View } from "react-native";
import { useAuth } from "~/auth/AuthProvider";
import { MenuRow } from "~/fan/MenuRow";
import { AppText } from "~/ui/AppText";
import { SettingsScreen } from "./SettingsScreen";

/** Account (App v8 F5): the email it signs in with, its profile, and deleting it. */
export function AccountPage() {
  const router = useRouter();
  const { state } = useAuth();
  const email = state.status === "signed-in" ? state.email : undefined;
  return (
    <SettingsScreen title="Account">
      {email ? (
        <View accessible accessibilityLabel={`Email, ${email}`}>
          <AppText variant="label" tone="muted">
            Email
          </AppText>
          <AppText variant="fBodyM" selectable>
            {email}
          </AppText>
        </View>
      ) : null}
      <View>
        <MenuRow title="Edit profile" detail="Name, bio and Instagram" onPress={() => router.push("/settings/profile")} />
        <MenuRow title="Privacy" detail="What other members see" onPress={() => router.push("/settings/privacy")} />
        <MenuRow title="Delete account" detail="What’s deleted and what’s kept" onPress={() => router.push("/delete-account")} last />
      </View>
    </SettingsScreen>
  );
}
