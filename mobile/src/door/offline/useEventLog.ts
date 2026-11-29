import { useEffect, useState, useSyncExternalStore } from "react";
import { useOfflineDoor } from "./OfflineDoorProvider";
import type { OfflineDoor } from "./offline-door";
import type { EventDoorLog } from "./queue";

const noSubscribe = () => () => undefined;

export const LOG_FAILED = "This phone’s storage couldn’t be read. Restart the app, then try again.";

interface Loaded {
  /** The door that opened it: another account's door (or a disposed one) never shares its log. */
  door: OfflineDoor;
  eventId: string;
  log: EventDoorLog | null;
  error: string | null;
}

/**
 * The event's Offline door log, once the account's Offline door is ready; re-renders as its rows change. Another
 * event's log is never handed back, nor another door's (another account's): a new `eventId`, or a new door, reads
 * as "not open yet" until its own has opened, and nothing is handed back while the door isn't ready.
 */
export function useEventLog(eventId: string): { log: EventDoorLog | null; error: string | null } {
  const offline = useOfflineDoor();
  const door = offline?.door ?? null;
  const ready = offline?.snapshot.status === "ready";
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!door || !ready) return;
    let live = true;
    door.openEvent(eventId).then(
      (log) => {
        if (live) setLoaded({ door, eventId, log, error: null });
      },
      () => {
        if (live) setLoaded({ door, eventId, log: null, error: LOG_FAILED });
      },
    );
    return () => {
      live = false;
    };
  }, [door, ready, eventId]);
  const current = ready && loaded?.eventId === eventId && loaded.door === door ? loaded : null;
  useSyncExternalStore(current?.log?.subscribe ?? noSubscribe, () => current?.log?.getVersion() ?? 0);
  return { log: current?.log ?? null, error: current?.error ?? null };
}
