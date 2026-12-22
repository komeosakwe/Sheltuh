import { useLocalSearchParams } from "expo-router";
import { WhosGoingScreen } from "~/fan/people/WhosGoingScreen";

/** Who's going to an event, from its page (App v8 E6). */
export default function WhosGoingRoute() {
  const { eventId } = useLocalSearchParams<{ eventId: string }>();
  return <WhosGoingScreen eventId={eventId} />;
}
