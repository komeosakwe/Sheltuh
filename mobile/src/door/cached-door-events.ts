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
 * What to save: the list just loaded, plus any event from the saved one that still has let-ins to review (a closed
 * event drops out of the live list, but the picker's Needs review section still names it).
 */
export function listToSave(loaded: DoorEvent[], saved: DoorEvent[] | null, reviews: Record<string, number>): DoorEvent[] {
  const ids = new Set(loaded.map((event) => event.eventId));
  const kept = (saved ?? []).filter((event) => !ids.has(event.eventId) && (reviews[event.eventId] ?? 0) > 0);
  return [...loaded, ...kept];
}

/**
 * The picker's list kept on the phone (encrypted in the Offline door's store, for this account only, wiped with
 * it): saved each time it loads, and read back so the door can still be opened without a connection (`offline`,
 * only when the list couldn't load), and so events under review keep their names (`saved`, always).
 */
export function useCachedDoorEvents(state: DoorEventsState): { offline: CachedDoorEvents | null; saved: CachedDoorEvents | null } {
  const offlineDoor = useOfflineDoor();
  const door = offlineDoor?.door ?? null;
  const reviews = offlineDoor?.snapshot.reviews;
  const [saved, setSaved] = useState<CachedDoorEvents | null>(null);
  const [read, setRead] = useState(false);
  const failed = state.status === "error";
  useEffect(() => {
    if (!door) return;
    let live = true;
    door.readCached(EVENT_LIST_CACHE).then(
      (stored) => {
        const parsed = stored ? parseDoorEvents(stored.value) : null;
        if (!live) return;
        setSaved(stored && parsed ? { events: parsed, savedAt: stored.savedAt } : null);
        setRead(true);
      },
      () => {
        if (live) setRead(true);
      },
    );
    return () => {
      live = false;
    };
  }, [door, failed]);
  const events = state.status === "ready" ? state.events : null;
  useEffect(() => {
    // After the saved list has been read, so events under review aren't dropped from it.
    if (!door || !events || !read) return;
    const list = listToSave(events, saved?.events ?? null, reviews ?? {});
    // Best effort: without it the picker just can't show a list offline.
    void door.saveCached(EVENT_LIST_CACHE, JSON.stringify(list)).catch(() => undefined);
  }, [door, events, read, saved, reviews]);
  return { offline: failed ? saved : null, saved };
}
