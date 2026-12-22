import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getMyOrganiser, MemberError } from "~/api/member";
import type { OrganiserRecord } from "~/shared";
import { isAbort } from "../load-errors";

export type MyHostState =
  | { status: "loading" }
  /** No application yet (the API's 404). */
  | { status: "none" }
  | { status: "host"; host: OrganiserRecord }
  /** The API wants a confirmed email first (403). */
  | { status: "unverified" }
  | { status: "error"; message: string };

/**
 * The account's own host application or host (GET /organisers/me), for the Post tab (docs/design/app-fan-b1.md
 * §6.9). Only for `account` (null: nothing is read). `reload` reads it again, keeping what's shown until the answer
 * (the tab calls it each time it's opened, and on a pull); one that fails keeps a host or "none" that's shown. A read refused with a 401 hands the session to
 * `onSignedOut` to check.
 */
export function useMyHost(
  api: ApiClient | null,
  account: string | null,
  onSignedOut: () => void,
): { state: MyHostState; refreshing: boolean; reload: () => void } {
  const [state, setState] = useState<MyHostState>({ status: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [scope, setScope] = useState({ api, account });
  if (scope.api !== api || scope.account !== account) {
    setScope({ api, account });
    setState({ status: "loading" });
    setRefreshing(false);
  }
  const controller = useRef<AbortController | null>(null);
  const signedOut = useRef(onSignedOut);
  useEffect(() => {
    signedOut.current = onSignedOut;
  }, [onSignedOut]);

  const reload = useCallback(() => {
    if (!api || !account) return;
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    setRefreshing(true);
    getMyOrganiser(api, mine.signal).then(
      (host) => {
        if (mine.signal.aborted) return;
        setRefreshing(false);
        setState(host ? { status: "host", host } : { status: "none" });
      },
      (error: unknown) => {
        if (mine.signal.aborted || isAbort(error)) return;
        setRefreshing(false);
        if (error instanceof MemberError && error.kind === "signed-out") signedOut.current();
        const failed: MyHostState =
          error instanceof MemberError && error.kind === "unverified"
            ? { status: "unverified" }
            : { status: "error", message: error instanceof MemberError && error.message ? error.message : "Something went wrong. Try again." };
        // A read again that fails keeps what was shown (it's read again the next time the tab opens).
        setState((current) => (current.status === "host" || current.status === "none" ? current : failed));
      },
    );
  }, [api, account]);

  // A read in flight belongs to its account: another account (or leaving) abandons it, so its answer can't land here.
  useEffect(() => () => controller.current?.abort(), [api, account]);

  return { state, refreshing, reload };
}
