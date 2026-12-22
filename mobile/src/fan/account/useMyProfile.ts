import { useCallback, useEffect, useState } from "react";
import { ApiError, type ApiClient } from "~/api/client";
import { getMyProfile } from "~/api/profile";
import { useAuth } from "~/auth/AuthProvider";
import { isAbort, loadErrorMessage, NO_API_MESSAGE } from "~/fan/load-errors";
import type { ProfileRecord } from "~/shared";

export type MyProfileState =
  | { status: "loading" }
  | { status: "error"; message: string }
  /** `profile` null: the account hasn't made one. */
  | { status: "ready"; profile: ProfileRecord | null };

export interface MyProfile {
  state: MyProfileState;
  /** From nothing (Try again). */
  reload: () => void;
  /** Again, keeping what's shown until the answer (back on the screen from editing it). */
  refresh: () => void;
  /** What a save answered: shown at once, without reading it again. */
  set: (profile: ProfileRecord | null) => void;
}

/** The signed-in account's member profile, read once per account; a 401 has the session checked. */
export function useMyProfile(api: ApiClient | null): MyProfile {
  const { state: auth, recheckSession } = useAuth();
  const account = auth.status === "signed-in" ? auth.userId : null;
  const [state, setState] = useState<MyProfileState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [scope, setScope] = useState({ api, account });
  if (scope.api !== api || scope.account !== account) {
    setScope({ api, account });
    setState({ status: "loading" });
  }
  useEffect(() => {
    if (!api || !account) return;
    const controller = new AbortController();
    getMyProfile(api, controller.signal).then(
      (profile) => {
        if (!controller.signal.aborted) setState({ status: "ready", profile });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        if (error instanceof ApiError && error.status === 401) void recheckSession().catch(() => undefined);
        const message = loadErrorMessage(error);
        setState((current) => (current.status === "ready" ? current : { status: "error", message }));
      },
    );
    return () => controller.abort();
  }, [api, account, attempt, recheckSession]);
  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const set = useCallback((profile: ProfileRecord | null) => setState({ status: "ready", profile }), []);
  return { state: api ? state : { status: "error", message: NO_API_MESSAGE }, reload, refresh, set };
}
