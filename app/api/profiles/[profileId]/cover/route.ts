import { getMemberCover } from "@/lib/server/handlers/profile-covers";
import { route } from "@/lib/server/route";

export const GET = route(getMemberCover);
