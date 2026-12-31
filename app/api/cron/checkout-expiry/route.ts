import { runCheckoutExpiryCron } from "@/lib/server/handlers/checkout-expiry";
import { route } from "@/lib/server/route";

// The sweep starts no new order after 25 seconds, and each order is two Stripe calls of 10 seconds at most (CHECKOUT_EXPIRY_RUN,
// lib/server/handlers/checkout-expiry.ts), so it ends within 45. The payment checks after it (RECOVERY_RUN,
// ./payment-recovery.ts there) start nothing new after 15 seconds more.
export const maxDuration = 120;

export const GET = route(runCheckoutExpiryCron);
