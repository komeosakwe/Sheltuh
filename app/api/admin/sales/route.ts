import { adminGetSales } from "@/lib/server/handlers/sales";
import { route } from "@/lib/server/route";

export const GET = route(adminGetSales);
