import { getPayoutAccount } from "@/lib/server/handlers/payout-account";
import { route } from "@/lib/server/route";

export const GET = route(getPayoutAccount);
