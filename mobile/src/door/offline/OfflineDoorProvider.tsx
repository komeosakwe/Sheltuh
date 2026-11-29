import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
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
  sync: { kind: "stopped" },
};

const OfflineDoorContext = createContext<OfflineDoorContextValue | null>(null);

/** The signed-in account's Offline door; null outside the door's screens. */
export function useOfflineDoor(): OfflineDoorContextValue | null {
  return useContext(OfflineDoorContext);
}

const noSubscribe = () => () => undefined;

/**
 * The Offline door for the signed-in account, around the door's screens (src/app/door/_layout.tsx). On mounting it
 * claims the phone's store for this account, so another account's let-ins and settings are wiped before anything
 * shows; it prunes, and starts syncing. It syncs again whenever NetInfo says the phone is back online and whenever
 * the app comes to the front. Signing out (src/door/sign-out.ts) wipes it.
 */
export function OfflineDoorProvider({ children, store }: { children: ReactNode; store?: DoorStore }) {
  const { state } = useAuth();
  const api = useApiClient();
  const account = state.status === "signed-in" ? state.userId : null;
  // One per account (and API client) while the door's screens are open.
  const door = useMemo(
    () =>
      api && account
        ? new OfflineDoor({ store: store ?? deviceDoorStore(), account, send: (eventId, scan, signal) => checkInTicket(api, eventId, scan, signal) })
        : null,
    [api, account, store],
  );

  useEffect(() => {
    if (!door) return;
    void door.init();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") door.wake();
    });
    return () => {
      subscription.remove();
      door.dispose();
    };
  }, [door]);

  const wake = useMemo(() => (door ? () => door.wake() : undefined), [door]);
  useOnline(wake);

  const snapshot = useSyncExternalStore(door?.subscribe ?? noSubscribe, () => (door ? door.getSnapshot() : api ? LOADING : UNAVAILABLE));
  const value = useMemo(() => ({ door, snapshot }), [door, snapshot]);
  return <OfflineDoorContext.Provider value={value}>{children}</OfflineDoorContext.Provider>;
}

const LOADING: OfflineDoorSnapshot = { status: "loading", error: null, enabled: false, vibrate: true, pending: 0, sync: { kind: "idle" } };
