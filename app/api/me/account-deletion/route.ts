import { getAccountDeletion, requestAccountDeletion } from "@/lib/server/handlers/account-deletion";
import { route } from "@/lib/server/route";

// A new request emails the admins after the response (Deps.defer; lib/server/email-outbox.ts sendReviewEmailsSoon).
export const maxDuration = 60;

export const GET = route(getAccountDeletion);
export const POST = route(requestAccountDeletion);
