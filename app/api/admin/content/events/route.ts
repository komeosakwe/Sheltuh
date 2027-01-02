import { searchContentEvents } from "@/lib/server/handlers/content-board";
import { route } from "@/lib/server/route";

export const GET = route(searchContentEvents);
