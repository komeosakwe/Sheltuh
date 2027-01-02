/**
 * The 400 for an organiser's event that isn't complete enough to list
 * (lib/listing-requirements.ts; docs/architecture/event-listing-fields.md, "Listing
 * requirements"): from January 2027 an organiser's publish or submit of a
 * draft or rejected event needs a one-line summary, access details, an About
 * of at least 50 words and an age limit. Enforced here, in the organiser's
 * publish and submit handlers, with no database change, as the profile
 * picture is (logo-refusal.ts): nothing already live is touched (a repeat
 * publish of a live event, its live edits, an event waiting for review, or
 * one published before going back up: publishedBefore), and admins' routes
 * (admin authoring, approving an event) never refuse it.
 *
 * Keep this module light: handlers/event-publish.ts imports it, and must not
 * load handlers/events.ts or ../event-input (the suburb table, lib/location.ts).
 */
import { LISTING_INCOMPLETE, LISTING_INCOMPLETE_CODE, listingRequirementErrors, publishedBefore } from "@/lib/listing-requirements";
import type { ListingIncompleteCode } from "@/lib/api/types";
import type { Db } from "./db";
import { HttpError } from "./http";
import { listingFieldsReady } from "./listing-fields";
import type { EventRecord } from "./types";

/** The error body's `code` (lib/api/types.ts ListingIncompleteCode). */
export const LISTING_INCOMPLETE_ERROR_CODE = LISTING_INCOMPLETE_CODE satisfies ListingIncompleteCode;

/**
 * Refuses (400 `code: "listing_incomplete"`, fieldErrors on each field still
 * missing: `summary`, `accessDetails`, `description`, `ageRestriction`) an
 * organiser's publish or submit of a draft or rejected event that
 * listingRequirementErrors finds incomplete. Any other status is left to the
 * database function, so a repeat publish of a live event is still a 200 and an
 * event already waiting for review still gets its own 409. An event published
 * before (an approval in its log, `ticketingLocked`: requireOwnEvent's read
 * has it) is never refused: one an admin unpublished, taken down with its
 * organiser, or unpublished by its organiser goes back up as it was listed
 * (decision, 31 Dec 2026: one with orders and no age limit couldn't choose a
 * stricter one, `age_restriction_tightened`). A rejected event that was
 * never published is still refused. Before the listing
 * fields' migration the summary and access details can't be saved, so only
 * About and the age limit are asked for then. Read before the write, not in
 * its transaction (as the logo): an edit in between from another tab is the
 * organiser's own, and an admin checks the event after the fact anyway.
 */
export async function refuseIncompleteListing(
  db: Db,
  event: Pick<EventRecord, "status" | "description" | "summary" | "accessDetails" | "ageRestriction" | "ticketingLocked">,
): Promise<void> {
  if (event.status !== "draft" && event.status !== "rejected") return;
  if (publishedBefore(event)) return;
  const missing = listingRequirementErrors(
    {
      summary: event.summary,
      accessDetails: event.accessDetails,
      description: event.description,
      ageRestriction: event.ageRestriction,
    },
    { listingFields: await listingFieldsReady(db) },
  );
  if (Object.keys(missing).length > 0) {
    throw new HttpError(400, LISTING_INCOMPLETE, missing, { code: LISTING_INCOMPLETE_ERROR_CODE });
  }
}
