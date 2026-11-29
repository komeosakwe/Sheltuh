import { adminListDoorEvents } from "~/api/admin";
import { ApiError, type ApiClient } from "~/api/client";
import { getOrganiserEventsSummary } from "~/api/organisers";
import { fromAdminEvent, fromOrganiserSummary, mayHaveMoreOpen, mergeDoorEvents, type DoorEvent } from "./picker";

/** Pages read per list at most: the lists are soonest first, so the door's window is always in the first few. */
export const MAX_PAGES = 4;
export const PAGE_SIZE = 50;

/** The account isn't an approved organiser (and isn't an admin): nothing to check in. */
export class NotAnOrganiserError extends Error {
  constructor() {
    super("For approved organisers");
    this.name = "NotAnOrganiserError";
  }
}

async function readPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor?: string }>,
  startsAt: (item: T) => string,
  now: number,
): Promise<T[]> {
  const items: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await fetchPage(cursor);
    items.push(...result.items);
    const last = result.items.at(-1);
    if (!result.nextCursor || !mayHaveMoreOpen(last ? startsAt(last) : undefined, now)) break;
    cursor = result.nextCursor;
  }
  return items;
}

/**
 * Every event this account can check in that the picker might show: its own live and sold-out events, plus,
 * for an admin, published events of platform-managed organisers. Sheltüh-ticketed only (filtering by time is
 * the picker's). An admin without an organiser of their own gets a 403 from the organiser list: that's just no
 * events of their own. Anyone else's 403 is NotAnOrganiserError. Other errors are thrown as they are.
 */
export async function loadDoorEvents(
  api: ApiClient,
  { isAdmin, now, signal }: { isAdmin: boolean; now: number; signal?: AbortSignal },
): Promise<DoorEvent[]> {
  const present = (event: DoorEvent | null): event is DoorEvent => event !== null;
  const own: Promise<DoorEvent[]> = readPages(
    (cursor) => getOrganiserEventsSummary(api, { filter: "live", cursor, limit: PAGE_SIZE, signal }),
    (item) => item.startsAt,
    now,
  ).then(
    (items) => items.map(fromOrganiserSummary).filter(present),
    (error: unknown): DoorEvent[] => {
      if (error instanceof ApiError && error.status === 403) {
        if (isAdmin) return [];
        throw new NotAnOrganiserError();
      }
      throw error;
    },
  );
  const platform: Promise<DoorEvent[]> = isAdmin
    ? readPages((cursor) => adminListDoorEvents(api, { cursor, limit: PAGE_SIZE, signal }), (item) => item.startsAt, now).then(
        (items) => items.map(fromAdminEvent).filter(present),
      )
    : Promise.resolve([]);
  const [ownEvents, platformEvents] = await Promise.all([own, platform]);
  return mergeDoorEvents(ownEvents, platformEvents);
}
