import { adminDeleteEventExtraPhoto } from "@/lib/server/handlers/event-extra-photos";
import { route } from "@/lib/server/route";

export const DELETE = route(adminDeleteEventExtraPhoto);
