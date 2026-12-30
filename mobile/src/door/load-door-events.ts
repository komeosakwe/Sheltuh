import { adminListDoorEvents } from "~/api/admin";
import { ApiError, type ApiClient } from "~/api/client";
import { getOrganiserEventsSummary } from "~/api/organisers";
import { DOOR_OPENS_BEFORE_MS, fromAdminEvent, fromOrganiserSummary, mayHaveMoreOpen, mergeDoorEvents, type DoorEvent } from "./picker";

/** Pages read per list per load: the lists are soonest first, so the door's window is nearly always in the first. */
export const MAX_PAGES = 4;
export const PAGE_SIZE = 50;

/** The account isn't an approved organiser (and isn't an admin): nothing to check in. */
export class NotAnOrganiserError extends Error {
  constructor() {
    super("For approved organisers");
    this.name = "NotAnOrganiserError";
  }
}

/** Where each list stopped when MAX_PAGES ran out while it could still hold an open door. */
export interface DoorContinuation {
  own?: string;
  platform?: string;
}

/**
 * The API's 403 for an admin whose session hasn't entered a two-step sign-in code (the web's lib/two-step.ts,
 * only while the site asks admins for one). The app has no code entry: those doors are checked in on the website.
 */
export function isTwoStepRequired(error: unknown): boolean {
  return error instanceof ApiError && error.status === 403 && error.body?.code === "mfa_required";
}

export interface DoorEventsLoad {
  events: DoorEvent[];
  /** Sheltüh-run events were left out because the site asked for a two-step sign-in code (isTwoStepRequired). */
  sheltuhRunNeedWebsite?: boolean;
  /** Not everything was read: "Load more" reads on from here. Null when nothing that could be open was left. */
  more: DoorContinuation | null;
  /**
   * When the list could start missing an event: the first unread event (each list's next page starts no sooner
   * than its last item) comes into the 12-hour window then. Null: every page was read.
   */
  freshUntil: number | null;
}

interface ListRead<T> {
  items: T[];
  /** Set when MAX_PAGES ran out while more could be open. */
  cursor?: string;
  /** As DoorEventsLoad's; null when the list was read to its end, or was cut short (then `cursor` is set). */
  freshUntil: number | null;
}

async function readPages<T>(
  fetchPage: (cursor: string | undefined) => Promise<{ items: T[]; nextCursor?: string }>,
  startsAt: (item: T) => string,
  now: number,
  from: string | undefined,
): Promise<ListRead<T>> {
  const items: T[] = [];
  let cursor = from;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await fetchPage(cursor);
    items.push(...result.items);
    if (!result.nextCursor) return { items, freshUntil: null };
    const last = result.items.at(-1);
    const lastStart = last ? Date.parse(startsAt(last)) : Number.NaN;
    if (!mayHaveMoreOpen(last ? startsAt(last) : undefined, now)) {
      return { items, freshUntil: Number.isFinite(lastStart) ? lastStart - DOOR_OPENS_BEFORE_MS : null };
    }
    cursor = result.nextCursor;
  }
  // Cut short: `more` says so, and reading again from the start wouldn't get further.
  return { items, cursor, freshUntil: null };
}

const present = (event: DoorEvent | null): event is DoorEvent => event !== null;

function earliest(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

/**
 * Every event this account can check in that the picker might show: its own live and sold-out events, plus,
 * for an admin, published events of platform-managed organisers. Sheltüh-ticketed only (filtering by time is
 * the picker's). An admin without an organiser of their own gets a 403 from the organiser list: that's just no
 * events of their own. Anyone else's 403 is NotAnOrganiserError. Other errors are thrown as they are.
 *
 * With `from` (a previous load's `more`), reads on only the lists that stopped early, from where they stopped.
 */
export async function loadDoorEvents(
  api: ApiClient,
  { isAdmin, now, signal, from }: { isAdmin: boolean; now: number; signal?: AbortSignal; from?: DoorContinuation },
): Promise<DoorEventsLoad> {
  const empty: ListRead<DoorEvent> = { items: [], freshUntil: null };
  const readOwn = !from || from.own !== undefined;
  const readPlatform = isAdmin && (!from || from.platform !== undefined);

  const own: Promise<ListRead<DoorEvent>> = readOwn
    ? readPages(
        (cursor) => getOrganiserEventsSummary(api, { filter: "live", cursor, limit: PAGE_SIZE, signal }),
        (item) => item.startsAt,
        now,
        from?.own,
      ).then(
        (read) => ({ ...read, items: read.items.map(fromOrganiserSummary).filter(present) }),
        (error: unknown): ListRead<DoorEvent> => {
          if (error instanceof ApiError && error.status === 403) {
            if (isAdmin) return empty;
            throw new NotAnOrganiserError();
          }
          throw error;
        },
      )
    : Promise.resolve(empty);
  let sheltuhRunNeedWebsite = false;
  const platform: Promise<ListRead<DoorEvent>> = readPlatform
    ? readPages((cursor) => adminListDoorEvents(api, { cursor, limit: PAGE_SIZE, signal }), (item) => item.startsAt, now, from?.platform).then(
        (read) => ({ ...read, items: read.items.map(fromAdminEvent).filter(present) }),
        (error: unknown): ListRead<DoorEvent> => {
          // The admin's own events still load; the screen says where the Sheltüh-run ones are.
          if (!isTwoStepRequired(error)) throw error;
          sheltuhRunNeedWebsite = true;
          return empty;
        },
      )
    : Promise.resolve(empty);

  const [ownRead, platformRead] = await Promise.all([own, platform]);
  const more = ownRead.cursor !== undefined || platformRead.cursor !== undefined ? { own: ownRead.cursor, platform: platformRead.cursor } : null;
  return {
    events: mergeDoorEvents(ownRead.items, platformRead.items),
    more,
    freshUntil: earliest(ownRead.freshUntil, platformRead.freshUntil),
    ...(sheltuhRunNeedWebsite ? { sheltuhRunNeedWebsite } : {}),
  };
}
