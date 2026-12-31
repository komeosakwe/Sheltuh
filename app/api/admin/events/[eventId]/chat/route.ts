import { adminGetEventChat } from "@/lib/server/handlers/event-chat";
import { route } from "@/lib/server/route";

export const GET = route(adminGetEventChat);
