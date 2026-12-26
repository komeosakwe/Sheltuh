import { adminConnectSalesMailbox } from "@/lib/server/handlers/sales-mail";
import { route } from "@/lib/server/route";

// The first read of the mailbox runs after the response.
export const maxDuration = 120;

export const POST = route(adminConnectSalesMailbox);
