import { ORGANISER_EVENT_FILTERS, type OrganiserEventFilter, type OrganiserEventSummary } from "./api/types";

/** The Events tab's filter from the address, and the paid-draft payouts check its cards make (lib/api/organiser-summary.ts). */

/**
 * The Events tab's filter from the address (`?filter=`): `live`, `drafts` or `past`; anything else,
 * none, or more than one (the first counts) is All.
 */
export function eventsFilterFrom(value: string | readonly string[] | null | undefined): OrganiserEventFilter {
  const first = typeof value === "string" ? value : value?.[0];
  return (ORGANISER_EVENT_FILTERS as readonly string[]).includes(first ?? "") ? (first as OrganiserEventFilter) : "all";
}

/**
 * A draft (or an event sent back) with paid tickets sold on Sheltüh, while payouts aren't set up: it
 * can't be published until they are. Paid: it has tickets on sale and they aren't all free.
 */
export function needsPayouts(
  event: Pick<OrganiserEventSummary, "stage" | "ticketingMode" | "free" | "capacity">,
  payoutsEnabled: boolean,
): boolean {
  const unpublished = event.stage === "draft" || event.stage === "unpublished" || event.stage === "changes_needed";
  return !payoutsEnabled && unpublished && event.ticketingMode !== "external" && !event.free && event.capacity > 0;
}
