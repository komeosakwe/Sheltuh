import { adminDeleteSalesPerson, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { route } from "@/lib/server/route";

export const PATCH = route(adminUpdateSalesPerson);
export const DELETE = route(adminDeleteSalesPerson);
