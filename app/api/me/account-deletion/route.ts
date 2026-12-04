import { getMyAccountDeletion, requestMyAccountDeletion } from "@/lib/server/handlers/account-deletion";
import { route } from "@/lib/server/route";

export const GET = route(getMyAccountDeletion);
export const POST = route(requestMyAccountDeletion);
