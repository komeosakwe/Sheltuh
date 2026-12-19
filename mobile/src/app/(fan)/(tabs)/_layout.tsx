import { Tabs } from "expo-router/js-tabs";
import { dark } from "~/theme/tokens";
import { TabBar } from "~/ui/TabBar";

/**
 * App v8's four tabs: Map (the For you feed), Search, Saved and Me, each its icon over its name. Post stays a route
 * (Me → Host on Sheltüh opens it) but isn't a tab: posting isn't in the MVP.
 */
export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: dark.background } }}>
      <Tabs.Screen name="index" options={{ title: "Map" }} />
      <Tabs.Screen name="search" options={{ title: "Search" }} />
      <Tabs.Screen name="post" options={{ title: "Post", tabBarAccessibilityLabel: "Post an event" }} />
      <Tabs.Screen name="saved" options={{ title: "Saved" }} />
      <Tabs.Screen name="me" options={{ title: "Me" }} />
    </Tabs>
  );
}
