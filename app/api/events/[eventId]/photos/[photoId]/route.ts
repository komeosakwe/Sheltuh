import { getEventExtraPhoto } from "@/lib/server/handlers/event-extra-photos";
import { route } from "@/lib/server/route";

export const GET = route(getEventExtraPhoto);
