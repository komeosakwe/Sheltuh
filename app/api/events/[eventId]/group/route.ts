import { getEventGroup, setEventGroup } from "@/lib/server/handlers/event-groups";
import { route } from "@/lib/server/route";

export const GET = route(getEventGroup);
export const PUT = route(setEventGroup);
