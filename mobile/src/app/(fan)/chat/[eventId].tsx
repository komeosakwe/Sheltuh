import { ChatScreen } from "~/fan/chat/ChatScreen";

/** An event's chat (docs/design/event-chat.md): `/chat/{eventId}?slug={the event's slug}`. */
export default function ChatRoute() {
  return <ChatScreen />;
}
