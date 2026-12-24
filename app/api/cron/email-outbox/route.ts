import { runEmailOutboxCron } from "@/lib/server/handlers/email-outbox";
import { route } from "@/lib/server/route";

// The drain stops claiming new jobs after 30 seconds (DRAIN_BUDGET_MS, lib/server/email-outbox.ts). The last send can
// still take up to 50 (SMTP's timeouts) and the trending refresh runs after it: 120 covers that worst case, so a run is
// never cut off mid-send (which would send that email again). Every 5 minutes (vercel.json), so runs don't overlap.
export const maxDuration = 120;

export const GET = route(runEmailOutboxCron);
