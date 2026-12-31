import { LISTING_INCOMPLETE_CODE } from "@/lib/listing-requirements";
import { ApiError } from "./client";
import type { ListingFieldsUnavailableCode, ListingIncompleteCode } from "./types";

/** The 503's `code` when a save sends a listing field the database can't store yet (lib/server/listing-fields.ts). */
export const LISTING_FIELDS_UNAVAILABLE_CODE = "listing_fields_unavailable" satisfies ListingFieldsUnavailableCode;

/**
 * A save (POST or PATCH /api/events, the live edit, or the admin's) sent a
 * summary, access details or postcode before the database has their
 * migration: 503 `code: "listing_fields_unavailable"`, nothing saved. The
 * same save without them goes through. Its own module, beside
 * lib/api/events.ts, so the editor's tests that stand in for the events API
 * keep the real check (as lib/api/logo-required.ts).
 */
export function isListingFieldsUnavailableError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 503 && err.body?.code === LISTING_FIELDS_UNAVAILABLE_CODE;
}

/**
 * An organiser's publish or submit was refused because the event is missing
 * what a listing needs (lib/listing-requirements.ts): 400 `code:
 * "listing_incomplete"`, fieldErrors on each field.
 */
export function isListingIncompleteError(err: unknown): err is ApiError {
  return err instanceof ApiError && err.status === 400 && err.body?.code === (LISTING_INCOMPLETE_CODE satisfies ListingIncompleteCode);
}
