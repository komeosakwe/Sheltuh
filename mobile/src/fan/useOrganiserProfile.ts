import { useCallback, useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getHostProfile, NotFoundError, type HostProfile } from "~/api/events";
import { isUuid } from "~/api/ids";
import { eventCache } from "./event-cache";
import { isAbort, loadErrorMessage, NO_API_MESSAGE } from "./load-errors";

export type HostState =
  | { status: "loading" }
  /** A 404 (not approved, or no such host), or an id that isn't one (no request was made). */
  | { status: "not-found" }
  /** Nothing to show, and the load failed. */
  | { status: "error"; message: string }
  | {
      status: "ready";
      profile: HostProfile;
      refreshing: boolean;
      /** Reading it again failed: what's shown stays, with a notice. */
      refreshError: string | null;
    };

const initialState = (organiserId: string): HostState => (isUuid(organiserId) ? { status: "loading" } : { status: "not-found" });

export interface HostLoad {
  state: HostState;
  /** Pull to refresh, or Try again. */
  reload: () => void;
}

/**
 * An approved host's public profile (plan §2.5): their facts, bio, links, and their upcoming and past events. Its
 * events seed the event cache, so one opens at once from here.
 */
export function useOrganiserProfile(api: ApiClient | null, organiserId: string): HostLoad {
  const [state, setState] = useState<HostState>(() => initialState(organiserId));
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState({ api, organiserId });
  if (scope.api !== api || scope.organiserId !== organiserId) {
    setScope({ api, organiserId });
    setState(initialState(organiserId));
  }

  useEffect(() => {
    if (!api || !isUuid(organiserId)) return;
    const controller = new AbortController();
    const startedAt = Date.now();
    getHostProfile(api, organiserId, controller.signal).then(
      (profile) => {
        if (controller.signal.aborted) return;
        eventCache.seedFromList([...profile.upcomingEvents, ...profile.recentEvents], startedAt);
        setState({ status: "ready", profile, refreshing: false, refreshError: null });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        if (error instanceof NotFoundError) {
          setState({ status: "not-found" });
          return;
        }
        const message = loadErrorMessage(error);
        setState((previous) => (previous.status === "ready" ? { ...previous, refreshing: false, refreshError: message } : { status: "error", message }));
      },
    );
    return () => controller.abort();
  }, [api, organiserId, attempt]);

  const reload = useCallback(() => {
    setState((previous) =>
      previous.status === "ready" ? { ...previous, refreshing: true, refreshError: null } : previous.status === "not-found" ? previous : { status: "loading" },
    );
    setAttempt((n) => n + 1);
  }, []);

  return { state: api ? state : { status: "error", message: NO_API_MESSAGE }, reload };
}
