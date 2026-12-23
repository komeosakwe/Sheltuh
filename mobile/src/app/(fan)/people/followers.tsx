import { useLocalSearchParams } from "expo-router";
import { FollowersScreen } from "~/fan/people/FollowersScreen";

/** The account's followers and who it follows (App v8 F4), from Me's numbers. */
export default function FollowersRoute() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return <FollowersScreen start={tab === "following" ? "following" : "followers"} />;
}
