import { AlbumScreen } from "~/fan/album/AlbumScreen";

/** An event's photo album (docs/design/event-chat.md §5.9): `/album/{eventId}?slug={the event's slug}`. */
export default function AlbumRoute() {
  return <AlbumScreen />;
}
