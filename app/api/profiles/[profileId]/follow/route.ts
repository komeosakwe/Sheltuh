import { followMember, unfollowMember } from "@/lib/server/handlers/member-follows";
import { route } from "@/lib/server/route";

export const POST = route(followMember);
export const DELETE = route(unfollowMember);
