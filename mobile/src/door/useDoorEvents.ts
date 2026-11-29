import { useCallback, useEffect, useState } from "react";
import { ApiError, type ApiClient } from "~/api/client";
import { loadDoorEvents, NotAnOrganiserError } from "./load-door-events";
import type { DoorEvent } from "./picker";

export type DoorEventsState =
  | { status: "loading" }
  | { status: "ready"; events: DoorEvent[]; refreshing: boolean }
  | { status: "not-organiser" }
  | { status: "signed-out" }
  | { status: "error"; message: string };

const NO_API: DoorEventsState = { status: "error", message: "This build has no Sheltüh address to load events from." };

/** The picker's events, loaded once and on demand (pull to refresh, Try again). */
export function useDoorEvents(api: ApiClient | null, isAdmin: boolean): { state: DoorEventsState; reload: () => void } {
  const [state, setState] = useState<DoorEventsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    loadDoorEvents(api, { isAdmin, now: Date.now(), signal: controller.signal }).then(
      (events) => {
        if (controller.signal.aborted) return;
        setState({ status: "ready", events, refreshing: false });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof NotAnOrganiserError) setState({ status: "not-organiser" });
        else if (error instanceof ApiError && error.status === 401) setState({ status: "signed-out" });
        else setState({ status: "error", message: error instanceof Error ? error.message : "Couldn’t load your events." });
      },
    );
    return () => controller.abort();
  }, [api, isAdmin, attempt]);

  const reload = useCallback(() => {
    setState((previous) => (previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }));
    setAttempt((n) => n + 1);
  }, []);
  return { state: api ? state : NO_API, reload };
}

/** The time now, moving on every `everyMs`, so On now / Today / Later and the door's window stay current. */
export function useNow(everyMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
