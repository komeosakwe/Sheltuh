import { removeFollower } from "@/lib/server/handlers/member-follows";
import { route } from "@/lib/server/route";

export const DELETE = route(removeFollower);
