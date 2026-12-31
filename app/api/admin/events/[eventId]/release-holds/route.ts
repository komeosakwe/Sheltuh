import { adminGetTicketHolds, adminReleaseTicketHolds } from "@/lib/server/handlers/admin";
import { route } from "@/lib/server/route";

export const GET = route(adminGetTicketHolds);
export const POST = route(adminReleaseTicketHolds);
