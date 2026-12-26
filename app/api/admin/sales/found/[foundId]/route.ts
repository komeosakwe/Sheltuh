import { adminAnswerSalesFound } from "@/lib/server/handlers/sales-mail";
import { route } from "@/lib/server/route";

// The emails with someone added are read after the response.
export const maxDuration = 120;

export const POST = route(adminAnswerSalesFound);
