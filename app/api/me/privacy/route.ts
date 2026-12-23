import { getMyPrivacy, putMyPrivacy } from "@/lib/server/handlers/member-privacy";
import { route } from "@/lib/server/route";

export const GET = route(getMyPrivacy);
export const PUT = route(putMyPrivacy);
