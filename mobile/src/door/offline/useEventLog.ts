import { useEffect, useState, useSyncExternalStore } from "react";
import { useOfflineDoor } from "./OfflineDoorProvider";
import type { EventDoorLog } from "./queue";

const noSubscribe = () => () => undefined;

/** The event's Offline door log, once the account's Offline door is ready; re-renders as its rows change. */
export function useEventLog(eventId: string): { log: EventDoorLog | null; error: string | null } {
  const offline = useOfflineDoor();
  const door = offline?.door ?? null;
  const ready = offline?.snapshot.status === "ready";
  const [state, setState] = useState<{ log: EventDoorLog | null; error: string | null }>({ log: null, error: null });
  useEffect(() => {
    if (!door || !ready) return;
    let live = true;
    door.openEvent(eventId).then(
      (log) => {
        if (live) setState({ log, error: null });
      },
      (error: unknown) => {
        if (live) setState({ log: null, error: error instanceof Error && error.message ? error.message : "Couldn’t open this phone’s offline door." });
      },
    );
    return () => {
      live = false;
    };
  }, [door, ready, eventId]);
  useSyncExternalStore(state.log?.subscribe ?? noSubscribe, () => state.log?.getVersion() ?? 0);
  return state;
}
