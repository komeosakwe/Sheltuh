import type { OrganiserEventFilter, OrganiserEventSummaryPage } from "~/shared";
import type { ApiClient } from "./client";

/**
 * One page of the organiser's Events tab (GET /api/organisers/me/events/summary), as the web's
 * lib/api/organiser-summary.ts: the caller's own events only, not ended soonest first. ApiError 403 without an
 * approved organiser, 401 signed out, 429 (with Retry-After) past 60 reads a minute.
 */
export function getOrganiserEventsSummary(
  api: ApiClient,
  options: { filter?: OrganiserEventFilter; cursor?: string; limit?: number; signal?: AbortSignal } = {},
): Promise<OrganiserEventSummaryPage> {
  const qs = new URLSearchParams();
  if (options.filter && options.filter !== "all") qs.set("filter", options.filter);
  if (options.cursor) qs.set("cursor", options.cursor);
  if (options.limit !== undefined) qs.set("limit", String(options.limit));
  const query = qs.toString();
  return api.request<OrganiserEventSummaryPage>(`/organisers/me/events/summary${query ? `?${query}` : ""}`, {
    signal: options.signal,
  });
}
