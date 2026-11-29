import type { AdminEventRecord, Paginated } from "~/shared";
import type { ApiClient } from "./client";

/**
 * Admins' doors: published events of platform-managed organisers that haven't ended, soonest first
 * (GET /api/admin/events?status=published&platformManaged=1&upcoming=1, the web admin's "Sheltüh-run" view).
 * ApiError 401/403 for anyone but an admin.
 */
export function adminListDoorEvents(
  api: ApiClient,
  options: { cursor?: string; limit?: number; signal?: AbortSignal } = {},
): Promise<Paginated<AdminEventRecord>> {
  const qs = new URLSearchParams({ status: "published", platformManaged: "1", upcoming: "1" });
  if (options.limit !== undefined) qs.set("limit", String(options.limit));
  if (options.cursor) qs.set("cursor", options.cursor);
  return api.request<Paginated<AdminEventRecord>>(`/admin/events?${qs}`, { signal: options.signal });
}
