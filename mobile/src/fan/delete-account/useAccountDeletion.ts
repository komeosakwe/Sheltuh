import { useCallback, useEffect, useRef, useState } from "react";
import { AccountDeletionError, getAccountDeletion } from "~/api/account";
import { RequestAbortedError, type ApiClient } from "~/api/client";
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

/**
 * What deleting the signed-in account would do (GET /api/me/account-deletion), read while `userId` is signed in
 * (again for each account; idle with none). `reload` reads it again and resolves to what it found (null on a
 * failure, which shows), for a screen that moves focus once the new state is there. An older answer never lands
 * over a newer read.
 */
export function useAccountDeletion(
  api: ApiClient | null,
  userId: string | null,
): { load: AccountDeletionLoad; reload: () => Promise<AccountDeletionState | null> } {
  // Bumped by reload: each read is for one account and one version, and its answer is kept with them.
  const [version, setVersion] = useState(0);
  const [answer, setAnswer] = useState<{ key: string; load: AccountDeletionLoad } | null>(null);
  // reload's callers, waiting for the next answer.
  const waiting = useRef<((state: AccountDeletionState | null) => void)[]>([]);
  const key = userId ? `${userId}:${version}` : null;

  useEffect(() => {
    if (!key || !api) return;
    const controller = new AbortController();
    const settle = (load: AccountDeletionLoad) => {
      if (controller.signal.aborted) return;
      setAnswer({ key, load });
      const waiters = waiting.current;
      waiting.current = [];
      for (const resolve of waiters) resolve(load.status === "ready" ? load.state : null);
    };
    getAccountDeletion(api, controller.signal).then(
      (state) => settle({ status: "ready", state }),
      (error: unknown) => {
        if (error instanceof RequestAbortedError) return;
        settle({ status: "error", error: error instanceof AccountDeletionError ? error : new AccountDeletionError("failed", String(error), 0) });
      },
    );
    return () => controller.abort();
  }, [api, key]);

  const reload = useCallback((): Promise<AccountDeletionState | null> => {
    if (!userId || !api) return Promise.resolve(null);
    return new Promise((resolve) => {
      waiting.current.push(resolve);
      setVersion((current) => current + 1);
    });
  }, [api, userId]);

  const load = !key ? IDLE : !api ? NO_API_LOAD : answer?.key === key ? answer.load : LOADING;
  return { load, reload };
}
