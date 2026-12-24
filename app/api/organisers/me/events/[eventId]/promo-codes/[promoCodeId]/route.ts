import { deletePromoCode, updatePromoCode } from "@/lib/server/handlers/promo-codes";
import { route } from "@/lib/server/route";

export const PATCH = route(updatePromoCode);
export const DELETE = route(deletePromoCode);
