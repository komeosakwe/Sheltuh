import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { getCheckInSummary } from "~/api/check-ins";
import type { ApiClient } from "~/api/client";
import { DOOR_TIMING, type CheckInSummary } from "~/shared";

interface SummaryState {
  summary: CheckInSummary | null;
  /** The first load failed (nothing to show yet). */
  firstError: unknown;
  /** A refresh after the first success failed: the last numbers stay. */
  refreshFailed: boolean;
  /** When the numbers on screen were last loaded (ISO). */
  updatedAt: string | null;
}

const INITIAL: SummaryState = { summary: null, firstError: null, refreshFailed: false, updatedAt: null };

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
    try {
      const summary = await getCheckInSummary(api, eventId);
      if (!mounted.current || mine < staleBefore.current || mine < applied.current) return;
      applied.current = mine;
      setState({ summary, firstError: null, refreshFailed: false, updatedAt: new Date().toISOString() });
    } catch (error) {
      if (!mounted.current || mine < applied.current) return;
      setState((prev) => (prev.summary ? { ...prev, refreshFailed: true } : { ...prev, firstError: error }));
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

  // Every 15 s in the foreground (none in the background), and straight away on coming back.
  const ready = state.summary !== null;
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

  const retryFirstLoad = useCallback(() => {
    setState(INITIAL);
    void load();
  }, [load]);

  /** An admission (+1) or undo (−1) shows at once, before the refresh confirms it. */
  const adjustCheckedIn = useCallback((delta: number) => {
    staleBefore.current = started.current + 1;
    setState((prev) => (prev.summary ? { ...prev, summary: { ...prev.summary, checkedIn: Math.max(0, prev.summary.checkedIn + delta) } } : prev));
  }, []);

  return { ...state, refreshing, scheduleRefresh, refreshNow, retryFirstLoad, adjustCheckedIn, load };
}
