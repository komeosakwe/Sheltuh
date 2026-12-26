import { adminDeleteSalesPerson, adminUpdateSalesPerson } from "@/lib/server/handlers/sales";
import { adminGetSalesPerson } from "@/lib/server/handlers/sales-board";
import { route } from "@/lib/server/route";

export const GET = route(adminGetSalesPerson);
export const PATCH = route(adminUpdateSalesPerson);
export const DELETE = route(adminDeleteSalesPerson);
