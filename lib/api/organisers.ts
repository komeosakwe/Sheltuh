import type { EventCategory } from "@/lib/types";
import { fetchCsv } from "./analytics";
import { ApiError, apiFetch, isApiConfigured, type GetToken } from "./client";
import type { OrganiserPayouts, OrganiserRecord, OrganiserTagsInput, PayoutAccount, PublicOrganiserProfile, SaleEmailsSetting } from "./types";

/**
 * Social handles, as the organiser types them: a leading '@' and surrounding
 * spaces are removed by the server. Not a URL. null or "" clears one.
 */
export interface OrganiserSocialHandlesInput {
  /** Up to 30 letters, numbers, full stops or underscores. */
  instagramHandle?: string | null;
  /** Up to 30 letters, numbers, full stops or underscores. */
  tiktokHandle?: string | null;
  /** The page's username (facebook.com/<page>): 5 to 50 letters, numbers or full stops. */
  facebookPage?: string | null;
  /** Up to 15 letters, numbers or underscores. */
  xHandle?: string | null;
  /**
   * A Spotify artist, podcast or profile: a pasted link (open.spotify.com/artist/…,
   * /show/…, /user/…, a spotify: URI) or `artist/<id>`, `show/<id>`, `user/<id>`.
   */
  spotifyPath?: string | null;
  /** The SoundCloud name (soundcloud.com/<name>) or a link to the profile. */
  soundcloudHandle?: string | null;
  /** A YouTube @handle, or a link to the channel (youtube.com/@handle, youtube.com/channel/UC…). */
  youtubeChannel?: string | null;
  /** A LinkedIn profile or company page: a pasted link, or `in/<slug>` / `company/<slug>`. */
  linkedinPath?: string | null;
}

export interface OrganiserApplicationInput extends OrganiserSocialHandlesInput {
  displayName: string;
  contactEmail: string;
  description: string;
  categories: EventCategory[];
  websiteUrl?: string;
  /**
   * A YouTube or Vimeo link (youtube.com/watch?v=…, youtu.be/…,
   * youtube.com/shorts/…, vimeo.com/{digits}); only the provider and id are
   * kept. Left out: unchanged on a resubmission; null or "" removes it.
   */
  featuredVideoUrl?: string | null;
}

/**
 * An approved organiser's profile edit (no new review). Fields left out are
 * unchanged; websiteUrl or a handle set to null or "" is cleared.
 */
export interface OrganiserProfileInput extends OrganiserSocialHandlesInput {
  description?: string;
  websiteUrl?: string | null;
  /** As OrganiserApplicationInput.featuredVideoUrl. No review; logged for admins. */
  featuredVideoUrl?: string | null;
}

export async function applyAsOrganiser(input: OrganiserApplicationInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/apply", { method: "POST", body: input, token });
}

export async function getMyOrganiser(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me", { token });
}

/** Edits and resubmits a rejected application (back to pending). */
export async function resubmitOrganiser(input: OrganiserApplicationInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me", { method: "PATCH", body: input, token });
}

/**
 * Edits an approved organiser's public profile; stays approved. 400 with
 * fieldErrors for an invalid field (or a changed displayName, contactEmail or
 * categories); 409 if the application isn't approved.
 */
export async function updateOrganiserProfile(input: OrganiserProfileInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me", { method: "PATCH", body: input, token });
}

/**
 * Uploads the caller's organiser logo: the image as-is (JPEG, PNG or WebP; at
 * most 2 MB, so downsize it first, lib/image.ts). The server fits it on a
 * white square and strips its metadata. Resolves to the organiser record with
 * its new `logoUrl`. ApiError 400 (`fieldErrors.logo`: not a supported image,
 * or over 24 megapixels), 403 (not approved), 409 (the account changed during
 * the upload), 413 (too large), 429 (20 a day), 503 (busy: try again).
 */
export async function uploadOrganiserLogo(image: Blob, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me/logo", { method: "PUT", body: image, token });
}

/** Removes the caller's organiser logo (any status). Idempotent; resolves to the record without `logoUrl`. ApiError 404 (no organiser). */
export async function deleteOrganiserLogo(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me/logo", { method: "DELETE", token });
}

/** The only shape `logoUrl` takes (lib/server/records.ts organiserLogoUrls): no `..` or other routes. */
const LOGO_URL = /^\/api\/organisers\/[0-9a-f-]{36}\/logo(\?[^#]*)?$/i;
export const isOrganiserLogoUrl = (url: string) => LOGO_URL.test(url);

/**
 * Fetches an organiser's logo with the bearer token (an <img> can't send
 * one): how an admin, or the owner, sees a logo that isn't public (the
 * organiser isn't approved). Only `/api/organisers/…` URLs, as the API sends
 * them in `logoUrl`. ApiError 404 when it can't be seen; status 0 offline.
 */
export async function fetchOrganiserLogo(url: string, getToken: GetToken, signal?: AbortSignal): Promise<Blob> {
  if (!isApiConfigured) throw new Error("The live API is not configured in this environment (Supabase is unset).");
  if (!isOrganiserLogoUrl(url)) throw new Error("Not a logo URL.");
  return fetchWithToken(url, getToken, signal);
}

/**
 * Uploads the caller's organiser cover image: the image as-is (JPEG, PNG or
 * WebP; at most 4 MB). The server crops it to fill 7:2 (2240 × 640, a smaller
 * image enlarged), flattens transparency onto white and strips its metadata.
 * Resolves to the organiser record with its new `coverUrl` and
 * `coverSmallUrl`. ApiError 400 (`fieldErrors.cover`: not a supported image,
 * over 24 megapixels, or too detailed to fit), 403 (not approved), 409 (the
 * account changed during the upload), 413 (too large), 429 (20 a day), 503
 * (busy: try again).
 */
export async function uploadOrganiserCover(image: Blob, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me/cover", { method: "PUT", body: image, token });
}

/** Removes the caller's organiser cover (any status). Idempotent; resolves to the record without `coverUrl`. ApiError 404 (no organiser). */
export async function deleteOrganiserCover(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me/cover", { method: "DELETE", token });
}

/** The only shape `coverUrl` / `coverSmallUrl` take (lib/server/records.ts organiserCoverUrls): no `..` or other routes. */
const COVER_URL = /^\/api\/organisers\/[0-9a-f-]{36}\/cover(\?[^#]*)?$/i;
export const isOrganiserCoverUrl = (url: string) => COVER_URL.test(url);

/**
 * Fetches an organiser's cover with the bearer token, as fetchOrganiserLogo:
 * how an admin, or the owner, sees a cover that isn't public. Only
 * `/api/organisers/{id}/cover` URLs. ApiError 404 when it can't be seen;
 * status 0 offline.
 */
export async function fetchOrganiserCover(url: string, getToken: GetToken, signal?: AbortSignal): Promise<Blob> {
  if (!isApiConfigured) throw new Error("The live API is not configured in this environment (Supabase is unset).");
  if (!isOrganiserCoverUrl(url)) throw new Error("Not a cover URL.");
  return fetchWithToken(url, getToken, signal);
}

/** The only shape a banner's image URLs take (lib/server/handlers/cover-library.ts libraryCoverUrls). */
const LIBRARY_COVER_URL = /^\/api\/cover-library\/[0-9a-f-]{36}\/image(\?[^#]*)?$/i;
export const isLibraryCoverUrl = (url: string) => LIBRARY_COVER_URL.test(url);

/**
 * Fetches a library banner with the bearer token: how an admin sees a hidden
 * one. Only `/api/cover-library/{id}/image` URLs. ApiError 404 when it can't
 * be seen; status 0 offline.
 */
export async function fetchLibraryCover(url: string, getToken: GetToken, signal?: AbortSignal): Promise<Blob> {
  if (!isApiConfigured) throw new Error("The live API is not configured in this environment (Supabase is unset).");
  if (!isLibraryCoverUrl(url)) throw new Error("Not a banner URL.");
  return fetchWithToken(url, getToken, signal);
}

/** GETs one of the API's own image URLs (already checked by the caller) with the bearer token, as a Blob. */
async function fetchWithToken(url: string, getToken: GetToken, signal?: AbortSignal): Promise<Blob> {
  const token = await getToken();
  let res: Response;
  try {
    res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, ...(signal ? { signal } : {}) });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new ApiError(0, "Couldn't reach the server. Check your connection and try again.");
  }
  if (!res.ok) throw new ApiError(res.status, `Request failed (${res.status}).`);
  return res.blob();
}

/**
 * Sets the chips on the caller's public profile: the whole new set (list
 * items and own words; lib/api/organiser-tags.ts has the rules, and
 * parseCustomTag checks an own word as the API does). Resolves to the
 * organiser record (`profileTags` in list order, `customTags` cleaned).
 * ApiError 400 (`fieldErrors.profileTags`, `fieldErrors.customTags` or
 * `fieldErrors["customTags.<i>"]`), 403 (not approved), 409 (the account
 * changed meanwhile).
 */
export async function setOrganiserTags(input: OrganiserTagsInput, getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me/tags", { method: "PUT", body: input, token });
}

/** Public: an approved organiser's profile and their published events. 404 for anything else. */
export function getOrganiserProfile(organiserId: string) {
  return apiFetch<PublicOrganiserProfile>(`/organisers/${encodeURIComponent(organiserId)}/profile`);
}

/** Starts (or resumes) Stripe Connect onboarding — returns the URL to send the organiser to. */
export async function connectStripeOnboarding(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<{ url: string }>("/organisers/me/connect/onboard", { method: "POST", token });
}

/** Re-syncs payoutsEnabled from Stripe's own account status. */
export async function refreshStripeConnectStatus(getToken: GetToken) {
  const token = await getToken();
  return apiFetch<OrganiserRecord>("/organisers/me/connect/refresh", { method: "POST", token });
}

/**
 * The signed-in organiser's money, per event with paid orders (newest end
 * first): paid out with the payment, waiting for its transfer (about 2 days
 * after the event ends) and sent, plus totals. ApiError 404 without an
 * organiser application.
 */
export async function getMyPayouts(getToken: GetToken, query: { limit?: number; cursor?: string } = {}) {
  const token = await getToken();
  const qs = new URLSearchParams({
    ...(query.limit ? { limit: String(query.limit) } : {}),
    ...(query.cursor ? { cursor: query.cursor } : {}),
  });
  return apiFetch<OrganiserPayouts>(`/organisers/me/payouts${qs.size > 0 ? `?${qs}` : ""}`, { token });
}

/**
 * The signed-in organiser's payouts statement for one calendar year
 * (OrganiserPayouts.statementYears), as a CSV file: per event, Gross,
 * Refunds (in full; partial refunds aren't subtracted), Fees absorbed,
 * Amount, and the paid or due date. No buyer data. ApiError 400 (not a year),
 * 404 without an organiser application, 429 past 20 an hour.
 */
export function downloadPayoutStatement(year: number, getToken: GetToken): Promise<Blob> {
  return fetchCsv(`/organisers/me/payouts/statement.csv?year=${encodeURIComponent(String(year))}`, getToken);
}

/**
 * The bank the signed-in organiser's payouts go to (bank name and last 4
 * digits, from Stripe), or `{ account: null }` when there's none to show.
 * ApiError 404 without an organiser application, 429 past 30 in 10 minutes.
 */
export async function getPayoutAccount(getToken: GetToken): Promise<PayoutAccount> {
  const token = await getToken();
  return apiFetch<PayoutAccount>("/organisers/me/payout-account", { token });
}

/**
 * Whether the signed-in organiser is emailed when tickets to their events
 * sell. `available: false`: not offered yet. ApiError 403 (not approved).
 */
export async function getSaleEmails(getToken: GetToken): Promise<SaleEmailsSetting> {
  const token = await getToken();
  return apiFetch<SaleEmailsSetting>("/organisers/me/sale-emails", { token });
}

/** Turns those emails on or off, straight away. ApiError 403 (not approved), 429 (30 changes an hour), 503 (not available yet). */
export async function setSaleEmails(enabled: boolean, getToken: GetToken): Promise<SaleEmailsSetting> {
  const token = await getToken();
  return apiFetch<SaleEmailsSetting>("/organisers/me/sale-emails", { method: "PUT", body: { enabled }, token });
}
