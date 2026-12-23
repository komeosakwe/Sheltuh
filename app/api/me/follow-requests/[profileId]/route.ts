import { approveFollowRequest, declineFollowRequest } from "@/lib/server/handlers/member-follows";
import { route } from "@/lib/server/route";

export const PUT = route(approveFollowRequest);
export const DELETE = route(declineFollowRequest);
