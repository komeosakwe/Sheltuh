/**
 * The 400 for an organiser without a profile picture (their logo,
 * private.organiser_logos): from December 2026 an organiser needs one before
 * they publish an event or send one for review (owner decision, 21 Dec 2026).
 * Enforced here, in the organiser's publish and submit handlers, with no
 * database change: nothing already live is touched, and an organiser without
 * one keeps their dashboard and their live events, and is only stopped at
 * their next publish or submit. Admin routes (admin authoring, approving an
 * event) are exempt: platform-managed organisers have no owner, so no way to
 * add a logo, and an admin's approval is a person's own judgement.
 *
 * Keep this module light: handlers/event-publish.ts imports it, and must not
 * load handlers/events.ts or ../event-input (the suburb table, lib/location.ts).
 */
import type { LogoRequiredCode, OrganiserRecord } from "@/lib/api/types";
import { HttpError } from "./http";
import type { EventRecord } from "./types";

/** The error body's `code` (lib/api/types.ts LogoRequiredCode). */
export const LOGO_REQUIRED_CODE = "logo_required" satisfies LogoRequiredCode;

export const LOGO_REQUIRED = "Add a profile picture before publishing.";

/** A 400 with `code: "logo_required"` and fieldErrors.logo. */
export function logoRequired(): HttpError {
  return new HttpError(400, LOGO_REQUIRED, { logo: LOGO_REQUIRED }, { code: LOGO_REQUIRED_CODE });
}

/**
 * Refuses (logoRequired) a draft or rejected event's publish or submit when
 * its organiser has no logo. Any other status is left to the database
 * function, so a repeat publish of a live event is still a 200 and an event
 * already waiting for review still gets its own 409. Read before the write,
 * not in its transaction: a logo removed in between (the organiser's own,
 * from another tab) doesn't stop that one publish.
 */
export function refuseWithoutLogo(organiser: Pick<OrganiserRecord, "logoUrl">, event: Pick<EventRecord, "status">): void {
  if (event.status !== "draft" && event.status !== "rejected") return;
  if (!organiser.logoUrl) throw logoRequired();
}
