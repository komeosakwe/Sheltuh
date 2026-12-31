import { startProCheckout } from "@/lib/server/handlers/host-plan";
import { route } from "@/lib/server/route";

export const POST = route(startProCheckout);
