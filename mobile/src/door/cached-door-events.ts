import { useEffect, useState } from "react";
import { isUuid } from "~/api/ids";
import { EVENT_LIST_CACHE } from "./offline/offline-door";
import { useOfflineDoor } from "./offline/OfflineDoorProvider";
import type { DoorEvent } from "./picker";
import type { DoorEventsState } from "./useDoorEvents";

const isString = (value: unknown): value is string => typeof value === "string";

/** One stored event, or null if it isn't one (a damaged or older value is dropped, never shown half-read). */
function eventOf(value: unknown): DoorEvent | null {
  if (typeof value !== "object" || value === null) return null;
  const v = value as Record<string, unknown>;
  if (!isUuid(v.eventId) || !isString(v.title) || !isString(v.startsAt) || !isString(v.endsAt) || !isString(v.timeZone)) return null;
  if (!isString(v.venueName) || !isString(v.suburb) || (v.runBy !== "organiser" && v.runBy !== "sheltuh")) return null;
  return {
    eventId: v.eventId,
    title: v.title,
    startsAt: v.startsAt,
    endsAt: v.endsAt,
    timeZone: v.timeZone,
    ...(isString(v.state) ? { state: v.state as DoorEvent["state"] } : {}),
    venueName: v.venueName,
    suburb: v.suburb,
    runBy: v.runBy,
  };
}

/** The saved list, or null when it's missing or unreadable. */
export function parseDoorEvents(value: string): DoorEvent[] | null {
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return null;
    const events = parsed.map(eventOf);
    return events.every((event): event is DoorEvent => event !== null) ? events : null;
  } catch {
    return null;
  }
}

export interface CachedDoorEvents {
  events: DoorEvent[];
  savedAt: number;
}

/**
 * The picker's list kept on the phone (encrypted in the Offline door's store, for this account only, wiped with
 * it): saved each time it loads, and read back when it can't, so the door can still be opened without a
 * connection. Null until there is one to show.
 */
export function useCachedDoorEvents(state: DoorEventsState): CachedDoorEvents | null {
  const door = useOfflineDoor()?.door ?? null;
  const [cached, setCached] = useState<CachedDoorEvents | null>(null);
  const events = state.status === "ready" ? state.events : null;
  useEffect(() => {
    if (!door || !events) return;
    // Best effort: without it the picker just can't show a list offline.
    void door.saveCached(EVENT_LIST_CACHE, JSON.stringify(events)).catch(() => undefined);
  }, [door, events]);
  const failed = state.status === "error";
  useEffect(() => {
    if (!door || !failed) return;
    let live = true;
    door.readCached(EVENT_LIST_CACHE).then(
      (saved) => {
        const parsed = saved ? parseDoorEvents(saved.value) : null;
        if (live) setCached(saved && parsed ? { events: parsed, savedAt: saved.savedAt } : null);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [door, failed]);
  return failed ? cached : null;
}
