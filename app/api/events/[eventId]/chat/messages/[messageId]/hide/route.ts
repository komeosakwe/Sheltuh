import { hideEventChatMessage } from "@/lib/server/handlers/event-chat";
import { route } from "@/lib/server/route";

export const POST = route(hideEventChatMessage);
