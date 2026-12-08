import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { Platform, StyleSheet, View } from "react-native";
import { useAuth } from "~/auth/AuthProvider";
import { useSignOutPrompt } from "~/auth/useSignOutPrompt";
import { MenuRow } from "~/fan/MenuRow";
import { FAN_SIGN_IN } from "~/fan/member/MemberProvider";
import { TabScreen } from "~/fan/TabScreen";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { versionLine } from "~/ui/version";

/**
 * Me (docs/design/app-fan-b1.md §6.7): the fan's account (signed in, its email and Sign out; signed out, Sign in),
 * the door for hosts and their staff (its own sign-in), About and legal, and the app's version. One Sheltüh account
 * for both: signing out here signs the door out too.
 */
export default function MeScreen() {
  const router = useRouter();
  const { state } = useAuth();
  const signOut = useSignOutPrompt();
  const version = versionLine(Constants.expoConfig, Platform.OS);
  return (
    <TabScreen title="Me">
      {state.status === "signed-in" ? (
        <View>
          <View style={styles.account}>
            <AppText variant="bodyS" tone="muted">
              Signed in as
            </AppText>
            <AppText variant="itemTitle" selectable>
              {state.email ?? "your Sheltüh account"}
            </AppText>
          </View>
          <MenuRow title="Sign out" role="button" onPress={signOut} last />
        </View>
      ) : state.status === "signed-out" ? (
        <MenuRow title="Sign in" detail="Save events and follow hosts" onPress={() => router.push(FAN_SIGN_IN)} last />
      ) : null}
      <View>
        <MenuRow title="Door check-in" detail="For hosts and their door staff" onPress={() => router.push("/door")} />
        <MenuRow title="About and legal" onPress={() => router.push("/acknowledgements")} last />
      </View>
      {version ? (
        <AppText variant="metaS" tone="muted" selectable>
          {version}
        </AppText>
      ) : null}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  account: { rowGap: 2, paddingVertical: space(1.5) },
});
