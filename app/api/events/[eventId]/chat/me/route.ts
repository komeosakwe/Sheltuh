import { joinEventChat, leaveEventChat } from "@/lib/server/handlers/event-chat";
import { route } from "@/lib/server/route";

export const PUT = route(joinEventChat);
export const DELETE = route(leaveEventChat);
