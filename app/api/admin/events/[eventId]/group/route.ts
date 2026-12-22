import { adminGetEventGroup, adminSetEventGroup } from "@/lib/server/handlers/event-groups";
import { route } from "@/lib/server/route";

export const GET = route(adminGetEventGroup);
export const PUT = route(adminSetEventGroup);
