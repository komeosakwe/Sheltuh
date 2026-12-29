import { recordEventShare } from "@/lib/server/handlers/event-shares";
import { route } from "@/lib/server/route";

export const POST = route(recordEventShare);
