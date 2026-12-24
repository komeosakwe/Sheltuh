import { createPromoCode, listPromoCodes } from "@/lib/server/handlers/promo-codes";
import { route } from "@/lib/server/route";

export const GET = route(listPromoCodes);
export const POST = route(createPromoCode);
