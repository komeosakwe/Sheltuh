import NetInfo from "@react-native-community/netinfo";
import { useEffect, useState } from "react";

/**
 * Whether the phone says it's online (NetInfo). It can be wrong both ways, so it only drives the banner and when
 * to sync: every scan is still sent, and a failed request is what decides "Not verified" or the Offline door.
 * Unknown (`null`, before NetInfo has looked) counts as online.
 */
export function useOnline(onBackOnline?: () => void): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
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
