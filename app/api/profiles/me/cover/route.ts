import { deleteMyCover, getMyCover, putMyCover } from "@/lib/server/handlers/profile-covers";
import { route } from "@/lib/server/route";

export const GET = route(getMyCover);
export const PUT = route(putMyCover);
export const DELETE = route(deleteMyCover);
