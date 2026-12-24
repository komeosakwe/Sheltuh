import { getHealth } from "@/lib/server/handlers/health";
import { route } from "@/lib/server/route";

export const GET = route(getHealth);
