import { MELBOURNE_DEFAULT_CENTER, onePerGroup, resolveMapCoordinates, type SheltuhEvent } from "~/shared";

/** A map region, as react-native-maps takes one: its centre and how many degrees it spans. */
export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/** Events close enough on the map at its current zoom to share one pin (App v8 C1's poster stacks). */
export interface EventCluster {
  /** Stable while the same events share it: the first event's id. */
  key: string;
  latitude: number;
  longitude: number;
  /** Its events, one for each: a pin that covers two of an event's places counts it once. */
  events: SheltuhEvent[];
  /** Every place it covers (the feed's `places`: one for each event and place). */
  places: SheltuhEvent[];
}

/** About how many pins fit across the map before they'd overlap (C1: 48pt posters on a 390pt map). */
const PINS_ACROSS = 6;
/** The map's start: inner Melbourne, a few suburbs across. */
const START_DELTA = 0.09;
/** The closest a stack zooms in to (a few streets), so one venue's events still spread a little. */
const MIN_DELTA = 0.012;

/** Each event placed on the map: its own coordinates or its suburb's centre (never Google's), else left off. */
export function placedEvents(events: SheltuhEvent[]): { event: SheltuhEvent; latitude: number; longitude: number }[] {
  return events.flatMap((event) => {
    const at = resolveMapCoordinates(event);
    return at ? [{ event, latitude: at.lat, longitude: at.lng }] : [];
  });
}

/**
 * Where the map starts: Melbourne's centre, a few suburbs across, set a little low so the centre shows in the band
 * between the top bar and the sheet.
 */
export const START_REGION: MapRegion = {
  latitude: MELBOURNE_DEFAULT_CENTER.lat - 0.015,
  longitude: MELBOURNE_DEFAULT_CENTER.lng,
  latitudeDelta: START_DELTA,
  longitudeDelta: START_DELTA,
};

/**
 * The events grouped into pins for `region`: a grid anchored to the globe (so a pan never reshuffles them), each cell
 * about a sixth of the map's width; each pin sits at its events' average, in the feed's order.
 */
export function clusterEvents(places: SheltuhEvent[], region: MapRegion, now: Date = new Date()): EventCluster[] {
  const lngCell = Math.max(region.longitudeDelta, 1e-6) / PINS_ACROSS;
  // A degree of longitude is shorter than one of latitude away from the equator: square cells on screen.
  const latCell = lngCell * Math.cos((region.latitude * Math.PI) / 180);
  const cells = new Map<string, { event: SheltuhEvent; latitude: number; longitude: number }[]>();
  for (const placed of placedEvents(places)) {
    const id = `${Math.floor(placed.latitude / latCell)}:${Math.floor(placed.longitude / lngCell)}`;
    const cell = cells.get(id);
    if (cell) cell.push(placed);
    else cells.set(id, [placed]);
  }
  return [...cells.values()].map((members) => ({
    key: members[0]?.event.id ?? "",
    latitude: members.reduce((sum, member) => sum + member.latitude, 0) / members.length,
    longitude: members.reduce((sum, member) => sum + member.longitude, 0) / members.length,
    events: onePerGroup(members.map((member) => member.event), now),
    places: members.map((member) => member.event),
  }));
}

/** The region that shows all of a stack's events with room around them (C5: a tapped stack opens out). */
export function regionAround(events: SheltuhEvent[]): MapRegion | null {
  const placed = placedEvents(events);
  if (placed.length === 0) return null;
  const lats = placed.map((point) => point.latitude);
  const lngs = placed.map((point) => point.longitude);
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const span = Math.max(MIN_DELTA, (north - south) * 2.2, (east - west) * 2.2);
  // The sheet covers the map's lower half: the stack's centre sits a little above the middle.
  return { latitude: (north + south) / 2 - span * 0.2, longitude: (east + west) / 2, latitudeDelta: span, longitudeDelta: span };
}

/** C5's sheet heading for a tapped stack: "Here & Now + 6 more nearby", or the one event's title. */
export function nearbyHeading(events: SheltuhEvent[]): string {
  const [first] = events;
  if (!first) return "";
  return events.length > 1 ? `${first.title} + ${events.length - 1} more nearby` : first.title;
}

/** The count in C1's sheet line: "49", or "49+" while more pages are unread. */
export function comingUpCount(count: number, more: boolean): string {
  return `${count}${more ? "+" : ""}`;
}

/** A pin's name for a screen reader: "Here & Now and 4 more events", or the one event's title. */
export function pinLabel(cluster: EventCluster): string {
  const [first] = cluster.events;
  if (!first) return "";
  const others = cluster.events.length - 1;
  return others > 0 ? `${first.title} and ${others} more ${others === 1 ? "event" : "events"}` : first.title;
}
