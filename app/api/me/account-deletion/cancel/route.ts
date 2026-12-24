import { cancelMyAccountDeletion } from "@/lib/server/handlers/account-deletion";
import { route } from "@/lib/server/route";

export const POST = route(cancelMyAccountDeletion);
