import { adminSetSalesTargets } from "@/lib/server/handlers/sales";
import { route } from "@/lib/server/route";

export const PATCH = route(adminSetSalesTargets);
