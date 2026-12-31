import { getEventInsights } from "@/lib/server/handlers/insights";
import { route } from "@/lib/server/route";

export const GET = route(getEventInsights);
