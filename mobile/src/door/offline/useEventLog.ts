import { useEffect, useState, useSyncExternalStore } from "react";
import { useOfflineDoor } from "./OfflineDoorProvider";
import type { EventDoorLog } from "./queue";

const noSubscribe = () => () => undefined;

export const LOG_FAILED = "This phone’s storage couldn’t be read. Restart the app, then try again.";

interface Loaded {
  eventId: string;
  log: EventDoorLog | null;
  error: string | null;
}

/**
 * The event's Offline door log, once the account's Offline door is ready; re-renders as its rows change. Another
 * event's log is never handed back: a new `eventId` reads as "not open yet" until its own has opened.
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
        if (live) setLoaded({ eventId, log, error: null });
      },
      () => {
        if (live) setLoaded({ eventId, log: null, error: LOG_FAILED });
      },
    );
    return () => {
      live = false;
    };
  }, [door, ready, eventId]);
  const current = loaded?.eventId === eventId ? loaded : null;
  useSyncExternalStore(current?.log?.subscribe ?? noSubscribe, () => current?.log?.getVersion() ?? 0);
  return { log: current?.log ?? null, error: current?.error ?? null };
}
