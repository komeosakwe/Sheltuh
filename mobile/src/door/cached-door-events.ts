import { useEffect, useRef, useState } from "react";
import { isUuid } from "~/api/ids";
import { EVENT_LIST_CACHE, type OfflineDoor } from "./offline/offline-door";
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
  // The door and load whose list was last sent to be saved, and that list: the store saves in order, so the last one
  // sent is what ends up on the phone, and the in-memory copy catching up doesn't save it again.
  const lastSaved = useRef<{ door: OfflineDoor; events: DoorEvent[]; json: string } | null>(null);
  const currentDoor = useRef(door);
  useEffect(() => {
    currentDoor.current = door;
  }, [door]);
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
    const json = JSON.stringify(list);
    const last = lastSaved.current;
    if (last && last.door === door && last.events === events && last.json === json) return;
    const sent = { door, events, json };
    lastSaved.current = sent;
    // Best effort: without it the picker just can't show a list offline.
    void door.saveCached(EVENT_LIST_CACHE, json).then(
      () => {
        // Still the last list sent for this door (even if the effect has run again since, skipping the same list).
        if (lastSaved.current !== sent || currentDoor.current !== door) return;
        // What's on the phone now, so the next save still keeps an event under review that has left the live list.
        // Unchanged, the same object stays (no re-render).
        setSaved((current) => (current && JSON.stringify(current.events) === json ? current : { events: list, savedAt: Date.now() }));
      },
      () => {
        // Not saved: the same list is tried again next time.
        if (lastSaved.current === sent) lastSaved.current = null;
      },
    );
  }, [door, events, read, saved, reviews]);
  return { offline: failed ? saved : null, saved };
}

/**
 * The event's time zone from the list saved on this phone, or undefined while it's read, when the event isn't in it
 * or when it can't be read. For when Sheltüh's own copy of the event (the check-in summary) hasn't loaded, offline
 * say, so the door's times aren't shown in Melbourne's zone for an event elsewhere. Sheltüh's copy stays first.
 */
export function useSavedEventZone(eventId: string): string | undefined {
  const door = useOfflineDoor()?.door ?? null;
  const [found, setFound] = useState<{ door: OfflineDoor; eventId: string; timeZone: string } | null>(null);
  useEffect(() => {
    if (!door) return;
    let live = true;
    door.readCached(EVENT_LIST_CACHE).then(
      (stored) => {
        const event = stored ? parseDoorEvents(stored.value)?.find((e) => e.eventId === eventId) : undefined;
        if (live) setFound(event ? { door, eventId, timeZone: event.timeZone } : null);
      },
      () => {
        // Best effort, as the picker's copy: unread, the times are in the platform's zone (as before this was
        // read), and a store that can't be used is already shown on the door.
      },
    );
    return () => {
      live = false;
    };
  }, [door, eventId]);
  // Only the answer for this door and event (not one still left from the last).
  return found && found.door === door && found.eventId === eventId ? found.timeZone : undefined;
}
