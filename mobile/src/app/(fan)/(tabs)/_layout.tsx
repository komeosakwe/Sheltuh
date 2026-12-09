import { Tabs } from "expo-router/js-tabs";
import { dark } from "~/theme/tokens";
import { TabBar } from "~/ui/TabBar";

/**
 * Scene, Search, Post, Saved and Me (docs/design/app-fan-b1.md §5.2): icon-only tabs, each named for screen readers
 * by its `tabBarAccessibilityLabel`, else its title ("Post" is said "Post an event").
 */
export default function TabsLayout() {
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: dark.background } }}>
      <Tabs.Screen name="index" options={{ title: "Scene" }} />
      <Tabs.Screen name="search" options={{ title: "Search" }} />
      <Tabs.Screen name="post" options={{ title: "Post", tabBarAccessibilityLabel: "Post an event" }} />
      <Tabs.Screen name="saved" options={{ title: "Saved" }} />
      <Tabs.Screen name="me" options={{ title: "Me" }} />
    </Tabs>
  );
}
