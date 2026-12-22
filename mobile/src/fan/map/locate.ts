import { Accuracy, getCurrentPositionAsync, getForegroundPermissionsAsync, getLastKnownPositionAsync, requestForegroundPermissionsAsync } from "expo-location";
import type { MapRegion } from "./clusters";

/** How far the map zooms in on where the person is: a few streets each way. */
export const AROUND_ME = 0.02;
/** A last-known position younger than this is good enough (it answers at once). */
const RECENT_MS = 60_000;

/**
 * Where the person is, for the map's locate-me button, or why not. The permission is asked here, on the button's
 * first tap, never at launch (While Using only). The position stays on the phone: it's only ever a region for the
 * map to move to, never sent to the API or stored.
 */
export type Located = { status: "found"; region: MapRegion } | { status: "denied" } | { status: "unavailable" };

export async function locateMe(): Promise<Located> {
  const permission = await getForegroundPermissionsAsync();
  const granted = permission.granted || (permission.canAskAgain && (await requestForegroundPermissionsAsync()).granted);
  if (!granted) return { status: "denied" };
  try {
    const position = (await getLastKnownPositionAsync({ maxAge: RECENT_MS })) ?? (await getCurrentPositionAsync({ accuracy: Accuracy.Balanced }));
    const { latitude, longitude } = position.coords;
    return { status: "found", region: { latitude, longitude, latitudeDelta: AROUND_ME, longitudeDelta: AROUND_ME } };
  } catch {
    // Location Services off, or no fix: the button says so, and the map stays where it is.
    return { status: "unavailable" };
  }
}
