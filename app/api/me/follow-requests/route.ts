import { listMyFollowRequests } from "@/lib/server/handlers/member-follows";
import { route } from "@/lib/server/route";

export const GET = route(listMyFollowRequests);
