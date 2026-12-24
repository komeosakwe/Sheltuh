import { adminGetHostPlan, adminGiveFreePro } from "@/lib/server/handlers/host-plan";
import { route } from "@/lib/server/route";

export const GET = route(adminGetHostPlan);
export const POST = route(adminGiveFreePro);
