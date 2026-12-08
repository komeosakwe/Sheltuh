import { Tabs } from "expo-router/js-tabs";
import { dark } from "~/theme/tokens";
import { TabBar } from "~/ui/TabBar";

/**
 * Scene, Search and Me (docs/design/app-fan-b1.md §5.2): icon-only tabs, each named for screen readers by its
 * title. "+" and Saved aren't in B1: hidden, not dead.
 */
export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: dark.background } }}>
      <Tabs.Screen name="index" options={{ title: "Scene" }} />
      <Tabs.Screen name="search" options={{ title: "Search" }} />
      <Tabs.Screen name="me" options={{ title: "Me" }} />
    </Tabs>
  );
}
