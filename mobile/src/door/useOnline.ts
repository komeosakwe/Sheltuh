import NetInfo from "@react-native-community/netinfo";
import { useEffect, useState } from "react";
import { appEnv, parseApiOrigin } from "~/config/env";
import { configureReachability } from "./net-reachability";

/**
 * NetInfo checks Sheltüh, never Google, before anything listens to it: configure() resets NetInfo and drops its
 * listeners, so it's done here, ahead of each subscription (and only once per origin), not in a parent's effect,
 * which would run after a child had subscribed. False when the build has no API origin: then nothing subscribes,
 * since NetInfo left unconfigured would ping Google's URL (and turning its check off reads as always offline).
 */
function ensureReachability(): boolean {
  const origin = parseApiOrigin(appEnv.apiOrigin);
  if (!origin) return false;
  configureReachability(origin);
  return true;
}

/**
 * Whether the phone says it's online (NetInfo). It can be wrong both ways, so it only drives the banner and when
 * to sync: every scan is still sent, and a failed request is what decides "Not verified" or the Offline door.
 * Unknown (`null`, before NetInfo has looked) counts as online for the banner, but `onBackOnline` waits after an
 * offline spell until Sheltüh's own check says reachable: NetInfo reports unknown only while that check is out, and
 * it always ends reachable or not (its request times out).
 */
export function useOnline(onBackOnline?: () => void): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => watchOnline(setOnline, onBackOnline), [onBackOnline]);
  return online;
}

/**
 * useOnline's subscription outside React (the album's uploads, which outlive its screen): `onChange` hears whether the
 * phone says it's online, and `onBackOnline` once Sheltüh's own check says reachable after an offline spell. Returns
 * the unsubscribe (nothing to undo in a build with no API origin).
 */
export function watchOnline(onChange: (online: boolean) => void, onBackOnline?: () => void): () => void {
  if (!ensureReachability()) return () => undefined;
  let wasOffline = false;
  return NetInfo.addEventListener((state) => {
    const offline = state.isConnected === false || state.isInternetReachable === false;
    onChange(!offline);
    if (offline) wasOffline = true;
    else if (wasOffline && state.isInternetReachable === true) {
      wasOffline = false;
      onBackOnline?.();
    }
  });
}
