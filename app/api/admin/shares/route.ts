import { adminGetShareCounts } from "@/lib/server/handlers/event-shares";
import { route } from "@/lib/server/route";

export const GET = route(adminGetShareCounts);
