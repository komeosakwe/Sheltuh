import { getSaleEmails, setSaleEmails } from "@/lib/server/handlers/sale-emails";
import { route } from "@/lib/server/route";

export const GET = route(getSaleEmails);
export const PUT = route(setSaleEmails);
