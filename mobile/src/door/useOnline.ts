import NetInfo from "@react-native-community/netinfo";
import { useEffect, useState } from "react";
import { appEnv, parseApiOrigin } from "~/config/env";
import { configureReachability } from "./net-reachability";

/**
 * NetInfo checks Sheltüh, never Google, before anything listens to it: configure() resets NetInfo and drops its
 * listeners, so it's done here, ahead of each subscription (and only once per origin), not in a parent's effect,
 * which would run after a child had subscribed.
 */
function ensureReachability(): void {
  const origin = parseApiOrigin(appEnv.apiOrigin);
  if (origin) configureReachability(origin);
}

/**
 * Whether the phone says it's online (NetInfo). It can be wrong both ways, so it only drives the banner and when
 * to sync: every scan is still sent, and a failed request is what decides "Not verified" or the Offline door.
 * Unknown (`null`, before NetInfo has looked) counts as online.
 */
export function useOnline(onBackOnline?: () => void): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    ensureReachability();
    let was = true;
    return NetInfo.addEventListener((state) => {
      const now = state.isConnected !== false && state.isInternetReachable !== false;
      setOnline(now);
      if (now && !was) onBackOnline?.();
      was = now;
    });
  }, [onBackOnline]);
  return online;
}
