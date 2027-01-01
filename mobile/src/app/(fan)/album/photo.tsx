import { Stack } from "expo-router";
import { PhotoViewer } from "~/fan/album/PhotoViewer";
import { dark } from "~/theme/tokens";
import { useReducedMotion } from "~/ui/useReducedMotion";

/**
 * One photo of an event's album, full screen (docs/design/event-chat.md §5.11): `/album/photo?eventId=&photoId=`, a
 * full-screen modal over the album that fades in and out (none under Reduce Motion), paging through what the album shows.
 */
export default function PhotoRoute() {
  const reducedMotion = useReducedMotion();
  return (
    <>
      <Stack.Screen options={{ presentation: "fullScreenModal", animation: reducedMotion ? "none" : "fade", contentStyle: { backgroundColor: dark.background } }} />
      <PhotoViewer />
    </>
  );
}
