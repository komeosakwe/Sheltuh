import { lookUpPromoCode } from "@/lib/server/handlers/promo-codes";
import { route } from "@/lib/server/route";

export const POST = route(lookUpPromoCode);
