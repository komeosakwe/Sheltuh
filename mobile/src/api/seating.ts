import type { SeatAvailability, SeatMapRecord } from "~/shared";
import { ApiError, type ApiClient } from "./client";
import { isUuid } from "./ids";

/**
 * Reserved seating's public reads for the app's seat picker (the web's lib/api/seating.ts getSeatMap and
 * getSeatAvailability; docs/architecture.md, "Reserved seating"). Both are public once the event is published, so no
 * token is sent. An id that isn't one never goes into a path: a 404 with no request, as the API would answer.
 */

const MAP_NOT_FOUND = "Seat map not found.";

/**
 * GET /api/events/{eventId}/seat-map?v={version} (SeatMapRecord). Pass the event's `seating.version`: the current
 * version's answer is cached for a year (a new map is a new version, so a new address); any other `v` is a 307 to the
 * current one, which fetch follows. ApiError 404: no map, or the event isn't published.
 */
export async function getSeatMap(api: ApiClient, eventId: string, version?: number, signal?: AbortSignal): Promise<SeatMapRecord> {
  if (!isUuid(eventId)) throw new ApiError(404, MAP_NOT_FOUND);
  const qs = version !== undefined && Number.isInteger(version) ? `?v=${version}` : "";
  return api.request<SeatMapRecord>(`/events/${eventId}/seat-map${qs}`, { auth: false, signal });
}

/**
 * GET /api/events/{eventId}/seat-availability (SeatAvailability): the bitmap of seats that can't be chosen now (sold,
 * held or blocked: one state), for map `version`. Shared by every buyer, at most 5 seconds old at the CDN. Decode it
 * with the shared unavailablePositions against the map's `seatCount`; another `version` means the map was replaced.
 */
export async function getSeatAvailability(api: ApiClient, eventId: string, signal?: AbortSignal): Promise<SeatAvailability> {
  if (!isUuid(eventId)) throw new ApiError(404, MAP_NOT_FOUND);
  return api.request<SeatAvailability>(`/events/${eventId}/seat-availability`, { auth: false, signal });
}
