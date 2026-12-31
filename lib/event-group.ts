import { hasEnded } from "./event-labels";
import { isSoldOut } from "./pricing";
import type { StateCode } from "./time-zones";
import type { SheltuhEvent } from "./types";

/**
 * One card for the same event (docs/architecture.md, "Dates of the same event"): the pure rules every list shares.
 * Each date stays its own event with its own page and tickets; a list only shows one of them.
 */

type Grouped = Pick<SheltuhEvent, "group">;

/** Whether two events are dates of the same event. Never for one that isn't linked to any. */
export function sameGroup(a: Grouped, b: Grouped): boolean {
  return a.group !== undefined && a.group.id === b.group?.id;
}

/** What a card that stands for all of an event's dates calls it: "Fashion Thrift Society", not "… Perth". */
export function cardTitle(event: Pick<SheltuhEvent, "title" | "group">): string {
  return event.group?.title ?? event.title;
}

/** An ended date's tag for the ones still to come: "+1 more date", "+3 more dates". */
export function moreDatesLabel(moreDates: number): string {
  return `+${moreDates} more ${moreDates === 1 ? "date" : "dates"}`;
}

/**
 * A card's tag for its event's dates to come, itself included: "2 cities" when each is in a city of its own, else
 * "5 dates". Null when this is the only one.
 */
export function datesLabel(event: SheltuhEvent, now: Date): string | null {
  const { group } = event;
  if (!group || group.moreDates < 1) return null;
  if (hasEnded(event, now)) return moreDatesLabel(group.moreDates);
  return group.cities ? `${group.cities} cities` : `${group.moreDates + 1} dates`;
}

/** Which date a card would rather show: one with tickets, then a sold-out one, then one that has ended. */
function standing(event: SheltuhEvent, now: Date): number {
  if (hasEnded(event, now)) return 2;
  return isSoldOut(event) ? 1 : 0;
}

/** onePerGroup's `areaOf` for a visitor with a saved state: that state, or anywhere else. None: everywhere is one area. */
export function stateArea(preferredState: StateCode | null | undefined): ((event: SheltuhEvent) => unknown) | undefined {
  // An event without a state is Victorian, as everywhere on the home.
  return preferredState ? (event) => (event.state ?? "VIC") === preferredState : undefined;
}

/**
 * `items` with one per group, in their order, and every ungrouped one. Call it after a list's own filters and
 * sorting, on everything it has loaded: the date kept is then the first that matched, so the card never shows a date
 * the visitor filtered out. A date that's sold out (or has ended) gives way to the group's next one in the list that
 * isn't; that one keeps its own place, so a list in date order stays in date order.
 *
 * `areaOf` (where a date is: its distance band, or whether it's in the visitor's state): a sold-out date only gives
 * way to one in the same area, so a nearby date is never swapped for one far away. An ended date gives way anywhere.
 */
export function onePerGroup<T extends SheltuhEvent>(items: readonly T[], now: Date): T[];
export function onePerGroup<T>(
  items: readonly T[],
  now: Date,
  eventOf: (item: T) => SheltuhEvent,
  areaOf?: (event: SheltuhEvent) => unknown,
): T[];
export function onePerGroup<T>(
  items: readonly T[],
  now: Date,
  eventOf: (item: T) => SheltuhEvent = (item) => item as SheltuhEvent,
  areaOf: (event: SheltuhEvent) => unknown = () => null,
): T[] {
  return onePerKey(items, now, eventOf, areaOf, (event) => event.group?.id);
}

/** Where an event is, for telling a group's places apart: its venue and suburb, as written. */
function placeKey(event: SheltuhEvent): string {
  return [event.venueName, event.suburb, event.state ?? "VIC"].map((part) => part.trim().toLowerCase()).join("\n");
}

/**
 * For a map: `items` with one per group *and place*, so four nights at one venue are one pin and two cities are two.
 * Which date stays is onePerGroup's rule.
 */
export function onePerPlace(items: readonly SheltuhEvent[], now: Date): SheltuhEvent[] {
  return onePerKey(
    items,
    now,
    (event) => event,
    () => null,
    (event) => event.group && `${event.group.id}\n${placeKey(event)}`,
  );
}

/** Whether two events are dates of the same event at the same place (one pin: onePerPlace). */
export function samePlace(a: SheltuhEvent, b: SheltuhEvent): boolean {
  return sameGroup(a, b) && placeKey(a) === placeKey(b);
}

function onePerKey<T>(
  items: readonly T[],
  now: Date,
  eventOf: (item: T) => SheltuhEvent,
  areaOf: (event: SheltuhEvent) => unknown,
  keyOf: (event: SheltuhEvent) => string | undefined,
): T[] {
  const kept = new Map<string, { item: T; standing: number; area: unknown }>();
  for (const item of items) {
    const event = eventOf(item);
    const key = keyOf(event);
    if (key === undefined) continue;
    const best = kept.get(key);
    const own = standing(event, now);
    const area = areaOf(event);
    if (!best || (own < best.standing && (best.standing === 2 || area === best.area))) {
      kept.set(key, { item, standing: own, area });
    }
  }
  return items.filter((item) => {
    const key = keyOf(eventOf(item));
    return key === undefined || kept.get(key)?.item === item;
  });
}
