import { runNewsletterCron } from "@/lib/server/handlers/newsletter";
import { route } from "@/lib/server/route";

// The sync starts no new row after 25 seconds, and each row is one beehiiv call of 8 seconds at most (NEWSLETTER_SYNC_RUN, lib/server/newsletter.ts), so it ends within about 35.
export const maxDuration = 60;

export const GET = route(runNewsletterCron);
