import { updateLiveEvent } from "@/lib/server/handlers/live-edit";
import { route } from "@/lib/server/route";

export const PATCH = route(updateLiveEvent);
