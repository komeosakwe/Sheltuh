import { useCallback, useEffect, useRef, useState } from "react";
import { AccountDeletionError, getAccountDeletion } from "~/api/account";
import { RequestAbortedError, type ApiClient } from "~/api/client";
import type { SessionCheck } from "~/auth/AuthProvider";
import type { AccountDeletionState } from "~/shared";
import { NO_API } from "./words";

export type AccountDeletionLoad =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; error: AccountDeletionError }
  | { status: "ready"; state: AccountDeletionState };

const IDLE: AccountDeletionLoad = { status: "idle" };
const LOADING: AccountDeletionLoad = { status: "loading" };
const NO_API_LOAD: AccountDeletionLoad = { status: "error", error: new AccountDeletionError("failed", NO_API, 0) };

export interface AccountDeletionOptions {
  /** After a 401: re-checks the session (AuthProvider.recheckSession), which ends it when Supabase refuses it. */
  recheck: () => Promise<SessionCheck>;
  /** The 401's session is over (and has been ended): the screen says so as it shows signed out. */
  onSignedOut: () => void;
}

/**
 * What deleting the signed-in account would do (GET /api/me/account-deletion), read while `userId` is signed in
 * (again for each account; idle with none). A 401 re-checks the session before anything shows: over, it's
 * `onSignedOut` (never an error with Try again); still good, the error. `reload` reads it again and resolves to what
 * it found (null on a failure, which shows), for a screen that moves focus once the new state is there; `update`
 * replaces what's shown (a host's request, made or cancelled). An older answer never lands over a newer read.
 * Every reload resolves, however its read ends (dropped, superseded, signed out, unmounted): null when it found nothing.
 */
export function useAccountDeletion(
  api: ApiClient | null,
  userId: string | null,
  { recheck, onSignedOut }: AccountDeletionOptions,
): {
  load: AccountDeletionLoad;
  reload: () => Promise<AccountDeletionState | null>;
  update: (state: AccountDeletionState) => void;
} {
  // Bumped by reload: each read is for one account and one version, and its answer is kept with them.
  const [version, setVersion] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; load: AccountDeletionLoad } | null>(null);
  // reload's callers, waiting for the next answer.
  const waiting = useRef<((state: AccountDeletionState | null) => void)[]>([]);
  const key = userId ? `${userId}:${version}` : null;
  // The latest callbacks, so a new one (each render's) never starts another read.
  const callbacks = useRef({ recheck, onSignedOut });
  useEffect(() => {
    callbacks.current = { recheck, onSignedOut };
  }, [recheck, onSignedOut]);

  useEffect(() => {
    if (!key || !api) {
      // No read to wait for (signed out, or no API): a reload asked for meanwhile is answered now.
      answerWaiting(waiting, null);
      return;
    }
    const controller = new AbortController();
    // This read answers the reloads asked for before it started (each is answered once, on every way it ends).
    const mine = waiting.current;
    waiting.current = [];
    let answered = false;
    const answerMine = (state: AccountDeletionState | null) => {
      if (answered) return;
      answered = true;
      for (const resolve of mine) resolve(state);
    };
    const settle = (load: AccountDeletionLoad) => {
      if (controller.signal.aborted) return answerMine(null);
      setAnswer({ key, load });
      answerMine(load.status === "ready" ? load.state : null);
    };
    const failed = async (error: unknown) => {
      if (error instanceof RequestAbortedError) return answerMine(null);
      const failure = error instanceof AccountDeletionError ? error : new AccountDeletionError("failed", String(error), 0);
      if (failure.kind === "signed-out") {
        const check = await callbacks.current.recheck().catch((): SessionCheck => "offline");
        // Said even though this read has been dropped meanwhile: the session ending is what dropped it.
        if (check === "signed-out") {
          answerMine(null);
          callbacks.current.onSignedOut();
          return;
        }
      }
      settle({ status: "error", error: failure });
    };
    getAccountDeletion(api, controller.signal).then((state) => settle({ status: "ready", state }), failed);
    return () => {
      controller.abort();
      answerMine(null);
    };
  }, [api, key]);

  // Unmounted: nothing more will be read.
  useEffect(() => () => answerWaiting(waiting, null), []);

  const reload = useCallback((): Promise<AccountDeletionState | null> => {
    if (!userId || !api) return Promise.resolve(null);
    return new Promise((resolve) => {
      waiting.current.push(resolve);
      setVersion((current) => current + 1);
    });
  }, [api, userId]);

  const update = useCallback(
    (state: AccountDeletionState) => {
      if (key) setAnswer({ key, load: { status: "ready", state } });
    },
    [key],
  );

  const load = !key ? IDLE : !api ? NO_API_LOAD : answer?.key === key ? answer.load : LOADING;
  return { load, reload, update };
}

/** Answers (and forgets) every reload still waiting. */
function answerWaiting(waiting: { current: ((state: AccountDeletionState | null) => void)[] }, state: AccountDeletionState | null) {
  const waiters = waiting.current;
  waiting.current = [];
  for (const resolve of waiters) resolve(state);
}
