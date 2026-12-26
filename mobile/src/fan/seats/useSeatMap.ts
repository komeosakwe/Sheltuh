import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { getSeatAvailability, getSeatMap } from "~/api/seating";
import type { SeatMapRecord, SheltuhEvent } from "~/shared";
import { isAbort, loadErrorMessage, NO_API_MESSAGE } from "../load-errors";
import { allUnavailable, buildSeatModel, readAvailability, type AvailabilityRead, type SeatModel, withTicketTypes } from "./model";

/**
 * Loading the seat map and keeping its availability live (docs/design/seating.md §5.2; the web's LiveSeatPage and its
 * 10-second poll).
 *
 * Caching: a map at a version never changes (a replaced map is a new version), so it's kept in memory for the run of
 * the app (a few events' worth), and the API's own answer is cacheable for a year at that address. It's public: no
 * account, order or hold is in it. Availability is never kept: every open, focus and poll reads it again.
 */

/** Availability is read this often while the picker is in front and the app is active (the web's AVAILABILITY_POLL_MS). */
export const AVAILABILITY_POLL_MS = 10_000;
/** After this many failed reads in a row the picker says availability may be out of date (§5.2). */
export const STALE_AFTER_FAILURES = 3;
/** How many maps the app keeps in memory (one per event and version). */
const MAP_CACHE_SIZE = 4;

const maps = new Map<string, SeatMapRecord>();

export const seatMapCache = {
  get(eventId: string, version: number): SeatMapRecord | undefined {
    return maps.get(`${eventId}@${version}`);
  },
  set(record: SeatMapRecord): void {
    const key = `${record.eventId}@${record.version}`;
    maps.delete(key);
    maps.set(key, record);
    while (maps.size > MAP_CACHE_SIZE) {
      const oldest = maps.keys().next().value;
      if (oldest === undefined) break;
      maps.delete(oldest);
    }
  },
  clear(): void {
    maps.clear();
  },
};

export type SeatMapState =
  | { status: "loading" }
  | { status: "error"; message: string }
  /** No map for this event (it isn't seated any more, or it's gone): the picker sends the buyer back. */
  | { status: "no-map" }
  | { status: "ready"; model: SeatModel; unavailable: ReadonlySet<number> };

async function loadMap(api: ApiClient, event: SheltuhEvent, version: number, signal: AbortSignal) {
  const cached = seatMapCache.get(event.id, version);
  const [record, availability] = await Promise.all([
    cached ? Promise.resolve(cached) : getSeatMap(api, event.id, version, signal),
    getSeatAvailability(api, event.id, signal),
  ]);
  seatMapCache.set(record);
  const model = buildSeatModel(event.id, record, event.ticketTypes);
  return { model, read: readAvailability(availability, model) };
}

/**
 * The event's map and what's unavailable on it, loaded together (a map without availability would offer taken seats).
 * `reloadMap(version)` loads a replaced map in place; the ready state stays on screen meanwhile.
 */
export function useSeatMap(api: ApiClient | null, event: SheltuhEvent | null) {
  const [state, setState] = useState<SeatMapState>({ status: "loading" });
  const [request, setRequest] = useState<{ version: number | null; n: number }>({ version: null, n: 0 });
  const eventId = event?.id ?? null;
  const eventVersion = event?.seating?.version ?? null;
  const eventRef = useRef(event);
  useEffect(() => {
    eventRef.current = event;
  });

  useEffect(() => {
    const current = eventRef.current;
    if (!eventId || !current) return;
    if (!api) {
      setState({ status: "error", message: NO_API_MESSAGE });
      return;
    }
    const version = request.version ?? eventVersion;
    if (version === null) {
      setState({ status: "no-map" });
      return;
    }
    const controller = new AbortController();
    (async () => {
      try {
        let loaded = await loadMap(api, current, version, controller.signal);
        // The bitmap names a newer map (it was replaced since the event was read): load that one, once.
        if (loaded.read.kind === "other-version") loaded = await loadMap(api, current, loaded.read.version, controller.signal);
        if (controller.signal.aborted) return;
        const read: AvailabilityRead = loaded.read;
        setState({
          status: "ready",
          model: loaded.model,
          // Unreadable, or still another version: every seat taken until the next good read, never every seat free.
          unavailable: read.kind === "ok" ? read.unavailable : allUnavailable(loaded.model.seatCount),
        });
      } catch (error) {
        if (controller.signal.aborted || isAbort(error)) return;
        if (error instanceof ApiError && error.status === 404) {
          setState({ status: "no-map" });
          return;
        }
        // A failed reload of a replaced map keeps the old one on screen (the next poll tries again).
        setState((previous) => (previous.status === "ready" ? previous : { status: "error", message: loadErrorMessage(error) }));
      }
    })();
    return () => controller.abort();
  }, [api, eventId, eventVersion, request]);

  const retry = useCallback(() => {
    setState({ status: "loading" });
    setRequest((r) => ({ version: r.version, n: r.n + 1 }));
  }, []);
  const reloadMap = useCallback((version?: number) => setRequest((r) => ({ version: version ?? r.version, n: r.n + 1 })), []);
  const setUnavailable = useCallback((unavailable: ReadonlySet<number>) => {
    setState((previous) => (previous.status === "ready" ? { ...previous, unavailable } : previous));
  }, []);

  // The event read again (back from a checkout): the same map, with its ticket types as they are now.
  const loaded = state.status === "ready" ? state.model : null;
  const ticketTypes = event?.ticketTypes;
  const model = useMemo(() => (loaded && ticketTypes ? withTicketTypes(loaded, ticketTypes) : loaded), [loaded, ticketTypes]);
  const shown = useMemo<SeatMapState>(() => (state.status === "ready" && model ? { ...state, model } : state), [state, model]);
  return { state: shown, retry, reloadMap, setUnavailable };
}

/**
 * Reads availability every AVAILABILITY_POLL_MS while `enabled` (the picker in front, the app active, not mid
 * hand-off), and at once each time it starts (opening, focus, the app back in front). Each answer is read against the
 * map on screen (`model`): `onRead` gets it; `onFailure` counts a failed read (no connection, a timeout, a server
 * error).
 */
export function useAvailabilityPoll({
  api,
  model,
  enabled,
  onRead,
  onFailure,
}: {
  api: ApiClient | null;
  model: Pick<SeatModel, "eventId" | "version" | "seatCount"> | null;
  enabled: boolean;
  onRead: (read: AvailabilityRead) => void;
  onFailure: () => void;
}) {
  const latest = useRef({ model, onRead, onFailure });
  useEffect(() => {
    latest.current = { model, onRead, onFailure };
  });
  const [active, setActive] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => setActive(next === "active"));
    return () => subscription.remove();
  }, []);
  const eventId = model?.eventId ?? null;

  useEffect(() => {
    if (!api || !eventId || !enabled || !active) return;
    let controller: AbortController | null = null;
    let disposed = false;
    const read = async () => {
      controller?.abort();
      const own = new AbortController();
      controller = own;
      try {
        const result = await getSeatAvailability(api, eventId, own.signal);
        const shown = latest.current.model;
        if (disposed || own.signal.aborted || !shown) return;
        latest.current.onRead(readAvailability(result, shown));
      } catch (error) {
        if (disposed || own.signal.aborted || isAbort(error)) return;
        latest.current.onFailure();
      }
    };
    void read();
    const timer = setInterval(() => void read(), AVAILABILITY_POLL_MS);
    return () => {
      disposed = true;
      clearInterval(timer);
      controller?.abort();
    };
  }, [api, eventId, enabled, active]);
}
