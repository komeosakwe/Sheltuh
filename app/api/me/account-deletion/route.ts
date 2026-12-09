import { getAccountDeletion } from "@/lib/server/handlers/account-deletion";
import { route } from "@/lib/server/route";

export const GET = route(getAccountDeletion);
