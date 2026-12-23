import { Tabs } from "expo-router/js-tabs";
import { dark } from "~/theme/tokens";
import { FrozenTab } from "~/ui/FrozenTab";
import { TabBar } from "~/ui/TabBar";

/**
 * Smooth tab switches: every tab is mounted at the start (`lazy: false`, while the opening page shows), so the
 * first visit to one doesn't build it on the tap; a tab not showing is at rest (FrozenTab: the map stays mounted, the
 * others are frozen), so a switch renders only the tab coming in; and the bar's square slides on the UI thread (TabBar).
 *
 * App v8's four tabs: Map (the For you feed), Search, Saved and Me, each its icon over its name. Post stays a route
 * (Me → Host on Sheltüh opens it) but isn't a tab: posting isn't in the MVP.
 */
export default function TabsLayout() {
  return (
    <Tabs
      tabBar={(props) => <TabBar {...props} />}
      screenOptions={{ headerShown: false, lazy: false, sceneStyle: { backgroundColor: dark.background } }}
      screenLayout={({ route, children }) => <FrozenTab tab={route.name}>{children}</FrozenTab>}
    >
      <Tabs.Screen name="index" options={{ title: "Map" }} />
      <Tabs.Screen name="search" options={{ title: "Search" }} />
      {/* Post isn't a tab (it opens from Me), so it's built only when it opens. */}
      <Tabs.Screen name="post" options={{ title: "Post", tabBarAccessibilityLabel: "Post an event", lazy: true }} />
      <Tabs.Screen name="saved" options={{ title: "Saved" }} />
      <Tabs.Screen name="me" options={{ title: "Me" }} />
    </Tabs>
  );
}
