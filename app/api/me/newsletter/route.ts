import { getMyNewsletter, putMyNewsletter } from "@/lib/server/handlers/newsletter";
import { route } from "@/lib/server/route";

// One database call, plus (after the response) one email or one beehiiv call of 8 seconds at most.
export const maxDuration = 60;

export const GET = route(getMyNewsletter);
export const PUT = route(putMyNewsletter);
