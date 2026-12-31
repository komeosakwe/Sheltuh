import { adminDeleteSalesEmail, adminUpdateSalesEmail } from "@/lib/server/handlers/sales-emails";
import { route } from "@/lib/server/route";

export const PATCH = route(adminUpdateSalesEmail);
export const DELETE = route(adminDeleteSalesEmail);
