import { adminLogSales } from "@/lib/server/handlers/sales";
import { route } from "@/lib/server/route";

export const POST = route(adminLogSales);
