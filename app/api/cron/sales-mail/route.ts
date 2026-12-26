import { runSalesMailCron } from "@/lib/server/handlers/sales-mail";
import { route } from "@/lib/server/route";

// The run stops starting work after 35 seconds (SALES_MAIL_RUN, lib/server/sales-sync.ts); its last calls have time limits of their own.
export const maxDuration = 120;

export const GET = route(runSalesMailCron);
