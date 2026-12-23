import { useCallback, useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getMe } from "~/api/me";
import { isAbort } from "~/fan/load-errors";
import type { AccountSummary } from "~/shared";

export type MyAccountState = { status: "loading" } | { status: "error" } | { status: "ready"; account: AccountSummary };

/** The signed-in account's username and when it can next be changed (GET /me), read once; `reload` tries again. */
export function useMyAccount(api: ApiClient | null): { state: MyAccountState; reload: () => void; set: (account: AccountSummary) => void } {
  const [state, setState] = useState<MyAccountState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!api) return;
    const controller = new AbortController();
    getMe(api, controller.signal).then(
      (account) => {
        if (!controller.signal.aborted) setState({ status: "ready", account });
      },
      (error: unknown) => {
        if (!controller.signal.aborted && !isAbort(error)) setState({ status: "error" });
      },
    );
    return () => controller.abort();
  }, [api, attempt]);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const set = useCallback((account: AccountSummary) => setState({ status: "ready", account }), []);
  return { state: api ? state : { status: "error" }, reload, set };
}
