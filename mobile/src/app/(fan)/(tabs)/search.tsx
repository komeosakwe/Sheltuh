import { useRouter } from "expo-router";
import { TabScreen } from "~/fan/TabScreen";
import { StateMessage } from "~/ui/StateMessage";

/** Search's place in the tabs. B1.3 replaces this with search and its filters (G1 to G3). */
export default function SearchScreen() {
  const router = useRouter();
  return (
    <TabScreen title="Search">
      <StateMessage
        title="Search is on its way"
        body="For now, find events on Scene and filter them by day, price or scene."
        action={{ label: "Go to Scene", onPress: () => router.navigate("/") }}
      />
    </TabScreen>
  );
}
