import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getOrder, getReceivedTicket } from "~/api/checkout";
import type { MyTicketItem } from "~/shared";
import { isAbort } from "../load-errors";
import { failureOf, type TicketsFailure } from "./load";
import type { TicketsCache } from "./tickets-cache";
import { itemKey, orderView, receivedView, type TicketView } from "./ticket-view";

export type TicketState =
  | { status: "loading" }
  | { status: "error"; failure: TicketsFailure }
  /** The order is still being confirmed (the webhook hasn't fulfilled it yet). */
  | { status: "pending" }
  | {
      status: "ready";
      view: TicketView;
      /** Shown from the cache (epoch ms it was saved): the read failed or hasn't answered yet. */
      cachedAt: number | null;
      /** The last read failed (the view stays). */
      refreshError: string | null;
    };

/** Gone from the phone once it's no longer a ticket: refunded, or not found. */
function keepsCache(view: TicketView): boolean {
  if (view.kind === "received") return view.status === "valid";
  return view.status === "paid" && view.refundReason === undefined;
}

/**
 * One ticket (docs/design/app-fan-b4.md §6.8): an order (GET /orders/by-session/{id}, with the account's token) or a
 * received ticket (GET /me/received-tickets/{id}). The saved copy shows at once, then it's read again; a read that
 * lands is saved (a refunded or unknown one is dropped). `account` null: a session that couldn't be refreshed.
 */
export function useTicket(
  api: ApiClient | null,
  account: string | null,
  item: MyTicketItem | null,
  cache: TicketsCache,
  onSignedOut: () => void,
): { state: TicketState; reload: () => void } {
  const [state, setState] = useState<TicketState>({ status: "loading" });
  const [scope, setScope] = useState({ item, account });
  if (scope.item !== item || scope.account !== account) {
    setScope({ item, account });
    setState({ status: "loading" });
  }
  const controller = useRef<AbortController | null>(null);
  const signedOut = useRef(onSignedOut);
  useEffect(() => {
    signedOut.current = onSignedOut;
  }, [onSignedOut]);

  const read = useCallback(
    (mine: AbortController) => {
      if (!item) return;
      const key = itemKey(item);
      if (!api || !account) return;
      const since = cache.epoch();
      const request: Promise<TicketView | "pending"> =
        item.kind === "order"
          ? getOrder(api, item.orderId, mine.signal).then((order) => (order.status === "pending" ? "pending" : orderView(order)))
          : getReceivedTicket(api, item.transferId, mine.signal).then(receivedView);
      request.then(
        (view) => {
          if (mine.signal.aborted) return;
          if (view === "pending") {
            setState({ status: "pending" });
            return;
          }
          if (keepsCache(view)) void cache.writeView(account, key, view, since).catch(() => undefined);
          else void cache.dropView(account, key, since).catch(() => undefined);
          setState({ status: "ready", view, cachedAt: null, refreshError: null });
        },
        (error: unknown) => {
          if (mine.signal.aborted || isAbort(error)) return;
          const failure = failureOf(error);
          if (failure.signedOut) signedOut.current();
          if (failure.notFound) void cache.dropView(account, key, since).catch(() => undefined);
          setState((current) =>
            current.status === "ready" && !failure.notFound ? { ...current, refreshError: failure.message } : { status: "error", failure },
          );
        },
      );
    },
    [api, account, item, cache],
  );

  useEffect(() => {
    if (!item) return;
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    void cache.readView(account, itemKey(item)).then(
      (saved) => {
        if (mine.signal.aborted) return;
        if (!saved) {
          // No account to read for (a session that couldn't be refreshed) and nothing saved: offline.
          if (!api || !account) setState({ status: "error", failure: failureOf(new Error("offline")) });
          return;
        }
        setState((current) => {
          if (current.status === "ready" && current.cachedAt === null) return current;
          if (current.status === "error" && (current.failure.notFound || current.failure.unverified)) return current;
          return { status: "ready", view: saved.view, cachedAt: saved.savedAt, refreshError: current.status === "error" ? current.failure.message : null };
        });
      },
      () => undefined,
    );
    read(mine);
    return () => mine.abort();
  }, [api, item, account, cache, read]);

  const reload = useCallback(() => {
    if (!api || !account) return;
    controller.current?.abort();
    const mine = new AbortController();
    controller.current = mine;
    setState((current) => (current.status === "ready" ? current : { status: "loading" }));
    read(mine);
  }, [api, account, read]);

  return { state, reload };
}
