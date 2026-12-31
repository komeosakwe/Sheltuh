import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { ApiError, type ApiClient } from "~/api/client";
import { SIGN_IN_EXPIRED } from "./door-words";
import { loadDoorEvents, NotAnOrganiserError, type DoorContinuation } from "./load-door-events";
import { mergeDoorEvents, type DoorEvent } from "./picker";
import { isSignInExpired } from "./scan-errors";

export type DoorEventsState =
  | { status: "loading" }
  | {
      status: "ready";
      events: DoorEvent[];
      refreshing: boolean;
      /** Not every event was read yet ("Load more"). */
      more: DoorContinuation | null;
      loadingMore: boolean;
      /** Loading more failed: said under the list, which stays. */
      moreError: string | null;
      /** Sheltüh-run events aren't in the list: they need a two-step sign-in code, which only the website takes. */
      sheltuhRunNeedWebsite?: boolean;
    }
  | { status: "not-organiser" }
  /** The API answered 401: the session needs checking (never treated as a sign-out here). */
  | { status: "session-check" }
  | { status: "error"; message: string };

/** Reloads on returning to the screen or the app are at least this far apart. */
export const REFRESH_THROTTLE_MS = 30_000;

const NO_API: DoorEventsState = { status: "error", message: "This build has no Sheltüh address to load events from." };
const FAILED = "Check your connection, then try again.";

/** An error's words for the screen: the client's own for a request that got no answer, fixed copy otherwise. */
function messageOf(error: unknown): string {
  if (isSignInExpired(error)) return SIGN_IN_EXPIRED;
  return error instanceof ApiError && error.status === 0 ? error.message : FAILED;
}

export interface DoorEvents {
  state: DoorEventsState;
  /** Load again now (Try again, pull to refresh). */
  reload: () => void;
  /** Load again unless that happened in the last REFRESH_THROTTLE_MS (the screen came back into view). */
  refreshIfStale: () => void;
  /** Read on where the last load stopped. */
  loadMore: () => void;
}

/**
 * The picker's events: loaded on first show, again (throttled) when the screen or the app comes back, when time
 * passes the point where the loaded pages could miss an event, and on demand.
 */
export function useDoorEvents(api: ApiClient | null, isAdmin: boolean, now: number): DoorEvents {
  const [state, setState] = useState<DoorEventsState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const lastStarted = useRef(0);
  const freshUntil = useRef<number | null>(null);
  const moreController = useRef<AbortController | null>(null);

  // A new account scope (another API client, or admin on or off) starts a full load, as reload does: the list is
  // marked refreshing at once, so Load more waits for it rather than reading on from the old list's continuation.
  const [scope, setScope] = useState({ api, isAdmin });
  if (scope.api !== api || scope.isAdmin !== isAdmin) {
    setScope({ api, isAdmin });
    setState((previous) => (previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }));
  }

  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    lastStarted.current = Date.now();
    moreController.current?.abort();
    loadDoorEvents(api, { isAdmin, now: Date.now(), signal: controller.signal }).then(
      (load) => {
        if (controller.signal.aborted) return;
        freshUntil.current = load.freshUntil;
        setState({
          status: "ready",
          events: load.events,
          refreshing: false,
          more: load.more,
          loadingMore: false,
          moreError: null,
          sheltuhRunNeedWebsite: load.sheltuhRunNeedWebsite,
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof NotAnOrganiserError) setState({ status: "not-organiser" });
        else if (error instanceof ApiError && error.status === 401) setState({ status: "session-check" });
        else setState({ status: "error", message: messageOf(error) });
      },
    );
    return () => controller.abort();
  }, [api, isAdmin, attempt]);

  const reload = useCallback(() => {
    setState((previous) => (previous.status === "ready" ? { ...previous, refreshing: true } : { status: "loading" }));
    setAttempt((n) => n + 1);
  }, []);

  const refreshIfStale = useCallback(() => {
    if (Date.now() - lastStarted.current < REFRESH_THROTTLE_MS) return;
    reload();
  }, [reload]);

  // Back from the background: the doors may have changed.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") refreshIfStale();
    });
    return () => subscription.remove();
  }, [refreshIfStale]);

  // Time moved past what the loaded pages cover.
  useEffect(() => {
    if (state.status === "ready" && freshUntil.current !== null && now >= freshUntil.current) refreshIfStale();
  }, [now, state.status, refreshIfStale]);

  const loadMore = useCallback(() => {
    // Not while a reload runs: it replaces the list and where it stops, so a page read on from the old one is stale.
    if (!api || state.status !== "ready" || !state.more || state.loadingMore || state.refreshing) return;
    const from = state.more;
    const controller = new AbortController();
    moreController.current?.abort();
    moreController.current = controller;
    setState({ ...state, loadingMore: true, moreError: null });
    loadDoorEvents(api, { isAdmin, now: Date.now(), signal: controller.signal, from }).then(
      (load) => {
        if (controller.signal.aborted) return;
        if (load.freshUntil !== null) {
          freshUntil.current = freshUntil.current === null ? load.freshUntil : Math.min(freshUntil.current, load.freshUntil);
        }
        setState((previous) =>
          previous.status === "ready"
            ? { ...previous, events: mergeDoorEvents(previous.events, load.events), more: load.more, loadingMore: false }
            : previous,
        );
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        // A 401 needs the session checking, as on the first load; any other failure is said under the list.
        if (error instanceof ApiError && error.status === 401) {
          setState({ status: "session-check" });
          return;
        }
        setState((previous) => (previous.status === "ready" ? { ...previous, loadingMore: false, moreError: messageOf(error) } : previous));
      },
    );
  }, [api, isAdmin, state]);

  useEffect(() => () => moreController.current?.abort(), []);

  return { state: api ? state : NO_API, reload, refreshIfStale, loadMore };
}
