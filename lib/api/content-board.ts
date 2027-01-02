import type { ContentBoard, ContentCampaign, ContentCampaignInput, ContentEventRef, ContentItem, ContentItemInput, TrackingLinkChoice } from "@/lib/content-board";
import { ApiError, apiFetch, type GetToken } from "./client";

/** The content board's calls (docs/architecture-content-board.md). Admins and the sales role; a 404 for anyone else. */

export async function getContentBoard(getToken: GetToken) {
  return apiFetch<ContentBoard>("/admin/content", { token: await getToken() });
}

/** Published events to link, by title or slug. */
export async function searchContentEvents(q: string, getToken: GetToken, signal?: AbortSignal) {
  return apiFetch<{ events: ContentEventRef[] }>(`/admin/content/events?q=${encodeURIComponent(q)}`, { token: await getToken(), signal });
}

/** The event's tracking links, made by its organiser. */
export async function getContentTrackingLinks(eventId: string, getToken: GetToken) {
  return apiFetch<{ links: TrackingLinkChoice[] }>(`/admin/content/events/${encodeURIComponent(eventId)}/links`, { token: await getToken() });
}

export async function createContentItem(input: ContentItemInput, getToken: GetToken) {
  return apiFetch<ContentItem>("/admin/content/items", { method: "POST", body: input, token: await getToken() });
}

/**
 * Changes only the fields given; `version` is the one on screen. ApiError 409
 * (`isContentChanged`) when someone else saved it since: its body's `item`
 * is how it is now.
 */
export async function updateContentItem(itemId: string, version: number, fields: Partial<ContentItemInput>, getToken: GetToken) {
  return apiFetch<ContentItem>(`/admin/content/items/${encodeURIComponent(itemId)}`, { method: "PATCH", body: { ...fields, version }, token: await getToken() });
}

export async function deleteContentItem(itemId: string, getToken: GetToken) {
  return apiFetch<void>(`/admin/content/items/${encodeURIComponent(itemId)}`, { method: "DELETE", token: await getToken() });
}

export async function createContentCampaign(input: ContentCampaignInput, getToken: GetToken) {
  return apiFetch<ContentCampaign>("/admin/content/campaigns", { method: "POST", body: input, token: await getToken() });
}

export async function updateContentCampaign(campaignId: string, version: number, input: ContentCampaignInput, getToken: GetToken) {
  return apiFetch<ContentCampaign>(`/admin/content/campaigns/${encodeURIComponent(campaignId)}`, { method: "PATCH", body: { ...input, version }, token: await getToken() });
}

export async function deleteContentCampaign(campaignId: string, getToken: GetToken) {
  return apiFetch<void>(`/admin/content/campaigns/${encodeURIComponent(campaignId)}`, { method: "DELETE", token: await getToken() });
}

/** Someone else saved it first. */
export const isContentChanged = (err: unknown) =>
  err instanceof ApiError && err.status === 409 && (err.body?.code === "item_changed" || err.body?.code === "campaign_changed");
