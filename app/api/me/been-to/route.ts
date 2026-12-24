import { listMyBeenTo } from "@/lib/server/handlers/been-to";
import { route } from "@/lib/server/route";

export const GET = route(listMyBeenTo);
