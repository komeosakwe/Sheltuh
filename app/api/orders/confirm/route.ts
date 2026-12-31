import { confirmFreeOrder } from "@/lib/server/handlers/free-orders";
import { route } from "@/lib/server/route";

// The ticket email, then the host's sale email, go after the response (sendOrderEmailsSoon), for up to 30 seconds (DRAIN_BUDGET_MS, lib/server/email-outbox.ts).
export const maxDuration = 60;

export const POST = route(confirmFreeOrder);
