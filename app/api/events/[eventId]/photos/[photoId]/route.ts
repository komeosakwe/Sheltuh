import { getEventExtraPhoto } from "@/lib/server/handlers/event-extra-photo-view";
import { route } from "@/lib/server/route";

export const GET = route(getEventExtraPhoto);
