import { getEventChatMessages, sendEventChatMessage } from "@/lib/server/handlers/event-chat";
import { route } from "@/lib/server/route";

export const GET = route(getEventChatMessages);
export const POST = route(sendEventChatMessage);
