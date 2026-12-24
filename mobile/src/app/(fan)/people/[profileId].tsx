import { useLocalSearchParams } from "expo-router";
import { PersonScreen } from "~/fan/people/PersonScreen";

/** A member's profile, from a Who's going list (App v8 U1). */
export default function PersonRoute() {
  const { profileId } = useLocalSearchParams<{ profileId: string }>();
  return <PersonScreen profileId={profileId} />;
}
