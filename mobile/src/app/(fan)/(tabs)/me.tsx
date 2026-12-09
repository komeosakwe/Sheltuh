import Constants from "expo-constants";
import { useRouter } from "expo-router";
import { Platform, View } from "react-native";
import { MenuRow } from "~/fan/MenuRow";
import { TabScreen } from "~/fan/TabScreen";
import { AppText } from "~/ui/AppText";
import { versionLine } from "~/ui/version";

/**
 * Me (docs/design/app-fan-b1.md §6.7): the door for hosts and their staff (its own sign-in), About and legal, and
 * the app's version. No fan sign-in in B1.
 */
export default function MeScreen() {
  const router = useRouter();
  const version = versionLine(Constants.expoConfig, Platform.OS);
  return (
    <TabScreen title="Me">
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
