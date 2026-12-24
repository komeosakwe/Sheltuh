import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { getCheckInSummary } from "~/api/check-ins";
import { ApiError, type ApiClient } from "~/api/client";
import { DOOR_TIMING, type CheckInSummary } from "~/shared";

interface SummaryState {
  summary: CheckInSummary | null;
  /** The first load failed (nothing to show yet). */
  firstError: unknown;
  /** A refresh after the first success failed: the last numbers stay. */
  refreshFailed: boolean;
  /** When the numbers on screen were last loaded (ISO). */
  updatedAt: string | null;
  /**
   * The latest load said this account can't check in here (401, 403, 404, 409), whether or not there are numbers
   * from before: the door closes. Cleared by a load that works.
   */
  terminalError: ApiError | null;
  /** Trying to reopen a closed door (after the session checked out): the door stays closed until it answers. */
  reopening: boolean;
  /** That try got no answer (offline, a 5xx): still closed, and it can be tried again. */
  reopenFailed: boolean;
}

const INITIAL: SummaryState = {
  summary: null,
  firstError: null,
  refreshFailed: false,
  updatedAt: null,
  terminalError: null,
  reopening: false,
  reopenFailed: false,
};

/** An answer that closes the door; anything else (no answer, a 5xx, 429) keeps it open. */
export function isTerminal(error: unknown): error is ApiError {
  return error instanceof ApiError && [401, 403, 404, 409].includes(error.status);
}

/**
 * The counters and the newest 20 scans (the web's useCheckInSummary, docs/design/check-in.md §5.A1): loaded on
 * opening, every 15 s while the app is in the foreground, at once when it comes back to the foreground, a second
 * after each result or undo (bursts collapse into one), and adjusted locally at once on an admission or undo.
 */
export function useCheckInSummary(api: ApiClient | null, eventId: string) {
  const [state, setState] = useState<SummaryState>(INITIAL);
  const [refreshing, setRefreshing] = useState(false);
  const started = useRef(0);
  const applied = useRef(0);
  /** Answers to requests started before a local adjustment are stale: the debounced refresh reconciles. */
  const staleBefore = useRef(0);
  const debounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(true);

  const load = useCallback(async () => {
    if (!api) return;
    started.current += 1;
    const mine = started.current;
    // Answers apply newest first, successes and failures alike: one older than the newest applied is dropped, so
    // an older success can't reopen a door a newer 403 closed.
    try {
      const summary = await getCheckInSummary(api, eventId);
      if (!mounted.current || mine < staleBefore.current || mine <= applied.current) return;
      applied.current = mine;
      setState({ ...INITIAL, summary, updatedAt: new Date().toISOString() });
    } catch (error) {
      if (!mounted.current || mine <= applied.current) return;
      applied.current = mine;
      // Only a newer success clears a terminal answer: a newer failure with no answer (offline, a 5xx) says nothing
      // new about access, so the door stays closed.
      setState((prev) => {
        const terminal = isTerminal(error);
        const terminalError = terminal ? error : prev.terminalError;
        const reopenFailed = !terminal && terminalError !== null && (prev.reopening || prev.reopenFailed);
        const next = { ...prev, terminalError, reopening: false, reopenFailed };
        return prev.summary ? { ...next, refreshFailed: true } : { ...next, firstError: error };
      });
    }
  }, [api, eventId]);

  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
      clearTimeout(debounce.current);
    };
  }, [load]);

  // Every 15 s in the foreground (none in the background), and straight away on coming back: once loaded, and
  // after a first load that failed for want of an answer (so counts come back by themselves), never after one
  // that closed the door.
  const ready = state.terminalError === null && (state.summary !== null || state.firstError !== null);
  useEffect(() => {
    if (!ready) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const start = () => {
      clearInterval(timer);
      timer = setInterval(() => void load(), DOOR_TIMING.pollMs);
    };
    if (AppState.currentState === "active") start();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        void load();
        start();
      } else {
        clearInterval(timer);
        timer = undefined;
      }
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [ready, load]);

  /** After a result or undo: one refresh a second later, however many happen in between. */
  const scheduleRefresh = useCallback(() => {
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => void load(), DOOR_TIMING.refreshDebounceMs);
  }, [load]);

  /** Pull to refresh, or Refresh: straight away, busy while it runs. */
  const refreshNow = useCallback(async () => {
    setRefreshing(true);
    try {
      await load();
    } finally {
      if (mounted.current) setRefreshing(false);
    }
  }, [load]);

  /**
   * Try again: after a first load with no answer, from scratch; after a closed door's session checked out, as a
   * reopen, which keeps it closed until Sheltüh's answer comes (a 401's recheck says nothing about the event).
   */
  const retryFirstLoad = useCallback(() => {
    setState((prev) => (prev.terminalError ? { ...prev, reopening: true, reopenFailed: false } : INITIAL));
    void load();
  }, [load]);

  /** An admission (+1) or undo (−1) shows at once, before the refresh confirms it. */
  const adjustCheckedIn = useCallback((delta: number) => {
    staleBefore.current = started.current + 1;
    setState((prev) => (prev.summary ? { ...prev, summary: { ...prev.summary, checkedIn: Math.max(0, prev.summary.checkedIn + delta) } } : prev));
  }, []);

  return { ...state, refreshing, scheduleRefresh, refreshNow, retryFirstLoad, adjustCheckedIn, load };
}
