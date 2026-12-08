import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { Platform, StyleSheet, View } from "react-native";
import { useAuth } from "~/auth/AuthProvider";
import { useAccountSignOut } from "~/door/sign-out";
import { MenuRow } from "~/fan/MenuRow";
import { FAN_SIGN_IN, FAN_SIGN_UP } from "~/fan/member/MemberProvider";
import { TabState } from "~/fan/member/TabState";
import { TabScreen } from "~/fan/TabScreen";
import { space } from "~/theme/tokens";
import { AppText } from "~/ui/AppText";
import { Button } from "~/ui/Button";
import { ButtonPair } from "~/ui/ButtonPair";
import { versionLine } from "~/ui/version";

/**
 * Me (docs/design/app-fan-b1.md §6.7): the fan's account (signed in, its email and Sign out; signed out, Sign in or
 * Create an account), the door for hosts and their staff (its own sign-in), About and legal, and the app's
 * version. One Sheltüh account for both: signing out here signs the door out too, with the door's own warning about
 * unsynced let-ins and its wipe (src/door/sign-out.ts).
 */
export default function MeScreen() {
  const router = useRouter();
  const { state } = useAuth();
  const signOut = useAccountSignOut();
  const version = versionLine(Constants.expoConfig, Platform.OS);
  return (
    <TabScreen title="Me">
      {state.status === "signed-in" ? (
        <View>
          <AppText variant="label" tone="muted">
            Signed in as
          </AppText>
          <AppText selectable style={styles.email}>
            {state.email ?? "your Sheltüh account"}
          </AppText>
          <View style={styles.signOut}>
            <Button hug="start" variant="outline" label="Sign out" onPress={signOut} />
          </View>
        </View>
      ) : state.status === "signed-out" ? (
        // Me has no primary action: the pair is solid and outline, never orange.
        <TabState
          compact
          title="Your account"
          body="Sign in to save events and follow hosts."
          actions={
            <ButtonPair>
              <Button paired variant="solid" label="Sign in" onPress={() => router.push(FAN_SIGN_IN)} />
              <Button paired variant="outline" label="Create an account" onPress={() => router.push(FAN_SIGN_UP)} />
            </ButtonPair>
          }
        />
      ) : null}
      <View style={styles.rows}>
        <MenuRow title="Door check-in" detail="For hosts and their door staff" onPress={() => router.push("/door")} />
        <MenuRow title="About and legal" onPress={() => router.push("/acknowledgements")} last />
      </View>
      {version ? (
        <AppText variant="metaS" tone="muted" selectable style={styles.version}>
          {version}
        </AppText>
      ) : null}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  email: { marginTop: space(0.5) },
  signOut: { marginTop: space(2) },
  // TabScreen's column puts 24 between blocks; the rows and the version line sit 32 below what's above them.
  rows: { marginTop: space(1) },
  version: { marginTop: space(1) },
});
