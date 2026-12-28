/**
 * Whether adding yourself to Who's Going on a Sheltüh-ticketed event needs a
 * ticket for it (docs/architecture.md, "Who's Going"). It doesn't: an account
 * with a confirmed email and a profile is enough. GOING_NEEDS_TICKET=1
 * (.env.example) brings the ticket rule back, with no migration.
 *
 * The one place it's decided: the handler passes it to private.set_going and
 * tells the pages (GoingSummary.needsTicket, MyGoingStatus), which follow the
 * answer. It covers new opt-ins only: whoever is on a list stays on it.
 *
 * Server-only (never NEXT_PUBLIC_), read when called. Redeploy after changing
 * it (Vercel needs that for any variable).
 */
export function goingNeedsTicket(): boolean {
  return process.env.GOING_NEEDS_TICKET?.trim() === "1";
}
