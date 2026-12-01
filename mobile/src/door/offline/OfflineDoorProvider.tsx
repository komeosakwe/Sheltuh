import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { AppState } from "react-native";
import { checkInTicket } from "~/api/check-ins";
import { useApiClient } from "~/api/useApiClient";
import { useAuth } from "~/auth/AuthProvider";
import { useOnline } from "../useOnline";
import { deviceDoorStore } from "./device";
import { OfflineDoor, type OfflineDoorSnapshot } from "./offline-door";
import type { DoorStore } from "./store";

interface OfflineDoorContextValue {
  door: OfflineDoor | null;
  snapshot: OfflineDoorSnapshot;
}

const UNAVAILABLE: OfflineDoorSnapshot = {
  status: "error",
  error: "This build has no Sheltüh address to check tickets with.",
  enabled: false,
  vibrate: true,
  pending: 0,
  reviews: {},
  reviewEvents: [],
  sync: { kind: "stopped" },
};

const LOADING: OfflineDoorSnapshot = { status: "loading", error: null, enabled: false, vibrate: true, pending: 0, reviews: {}, reviewEvents: [], sync: { kind: "idle" } };

const OfflineDoorContext = createContext<OfflineDoorContextValue | null>(null);

/** The signed-in account's Offline door; null outside the door's screens. */
export function useOfflineDoor(): OfflineDoorContextValue | null {
  return useContext(OfflineDoorContext);
}

const noSubscribe = () => () => undefined;

/** Holds the current OfflineDoor so an effect can publish it without setting React state in its body. */
function doorHolder() {
  let current: OfflineDoor | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set(next: OfflineDoor | null) {
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The Offline door for the signed-in account, around the door's screens (src/app/door/_layout.tsx). On mounting it
 * claims the phone's store for this account, so another account's let-ins and settings are wiped before anything
 * shows; it prunes, and starts syncing. It syncs again whenever NetInfo says the phone is back online and whenever
 * the app comes to the front. A door is made per account and ended for good on unmount, and its replays only go
 * while that account is the one signed in. Signing out on purpose (src/door/sign-out.ts) wipes it.
 */
export function OfflineDoorProvider({ children, store }: { children: ReactNode; store?: DoorStore }) {
  const { state } = useAuth();
  const api = useApiClient();
  const account = state.status === "signed-in" ? state.userId : null;
  // Read by the sync before every replay, so it never needs the door remade.
  const signedIn = useRef<string | null>(account);
  useEffect(() => {
    signedIn.current = account;
  }, [account]);
  const [holder] = useState(doorHolder);

  useEffect(() => {
    if (!api || !account) return;
    const created = new OfflineDoor({
      store: store ?? deviceDoorStore(),
      account,
      send: (eventId, scan, signal) => checkInTicket(api, eventId, scan, signal),
      signedInAccount: () => signedIn.current,
    });
    holder.set(created);
    void created.init();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") created.wake();
    });
    return () => {
      subscription.remove();
      created.dispose();
      if (holder.get() === created) holder.set(null);
    };
  }, [api, account, store, holder]);

  // Only the signed-in account's own door: in the render where the account has just changed, the last account's
  // door is still held (its effect cleanup hasn't run yet), and nothing may use it.
  const held = useSyncExternalStore(holder.subscribe, holder.get);
  const door = held && held.account === account ? held : null;
  const wake = useMemo(() => (door ? () => door.wake() : undefined), [door]);
  useOnline(wake);

  const snapshot = useSyncExternalStore(door?.subscribe ?? noSubscribe, () => (door ? door.getSnapshot() : api ? LOADING : UNAVAILABLE));
  const value = useMemo(() => ({ door, snapshot }), [door, snapshot]);
  return <OfflineDoorContext.Provider value={value}>{children}</OfflineDoorContext.Provider>;
}
