import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";
import { useAuth } from "~/auth/AuthProvider";
import { MenuRow } from "~/fan/MenuRow";
import { usePalette } from "~/theme/palette";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Icon } from "~/ui/Icon";
import { SettingsScreen } from "./SettingsScreen";

/** Account (App v8 F5): the email it signs in with, and deleting it. (Change password has no signed-in form yet.) */
export function AccountPage() {
  const router = useRouter();
  const palette = usePalette();
  const { state } = useAuth();
  const email = state.status === "signed-in" ? state.email : undefined;
  return (
    <SettingsScreen title="Account">
      <View>
        {email ? (
          <View accessible accessibilityLabel={`Email, ${email}`} style={[styles.email, { borderBottomColor: palette.surfaceBorder }]}>
            <Icon name="mail" size={20} color={palette.foreground} />
            <View style={styles.words}>
              <AppText variant="fBodyM">Email</AppText>
              <AppText variant="fMono" tone="muted" selectable>
                {email}
              </AppText>
            </View>
          </View>
        ) : null}
        <MenuRow title="Delete account" icon="account" onPress={() => router.push("/delete-account")} last />
      </View>
    </SettingsScreen>
  );
}

const styles = StyleSheet.create({
  email: { minHeight: 64, paddingVertical: space(1.5), flexDirection: "row", alignItems: "center", columnGap: space(2), borderBottomWidth: 1 },
  words: { flex: 1, rowGap: 2 },
});
