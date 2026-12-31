import { deleteEventChatMessage } from "@/lib/server/handlers/event-chat";
import { route } from "@/lib/server/route";

export const DELETE = route(deleteEventChatMessage);
