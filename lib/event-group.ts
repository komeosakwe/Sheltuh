import { hasEnded } from "./event-labels";
import { isSoldOut } from "./pricing";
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

/** A card's tag for its event's other dates: "+1 more date", "+3 more dates". */
export function moreDatesLabel(moreDates: number): string {
  return `+${moreDates} more ${moreDates === 1 ? "date" : "dates"}`;
}

/** Which date a card would rather show: one with tickets, then a sold-out one, then one that has ended. */
function standing(event: SheltuhEvent, now: Date): number {
  if (hasEnded(event, now)) return 2;
  return isSoldOut(event) ? 1 : 0;
}

/**
 * `items` with one per group, in their order, and every ungrouped one. Call it after a list's own filters and
 * sorting, on everything it has loaded: the date kept is then the first that matched, so the card never shows a date
 * the visitor filtered out. A date that's sold out (or has ended) gives way to the group's next one in the list that
 * isn't; that one keeps its own place, so a list in date order stays in date order.
 */
export function onePerGroup<T extends SheltuhEvent>(items: readonly T[], now: Date): T[];
export function onePerGroup<T>(items: readonly T[], now: Date, eventOf: (item: T) => SheltuhEvent): T[];
export function onePerGroup<T>(
  items: readonly T[],
  now: Date,
  eventOf: (item: T) => SheltuhEvent = (item) => item as SheltuhEvent,
): T[] {
  const kept = new Map<string, { item: T; standing: number }>();
  for (const item of items) {
    const event = eventOf(item);
    if (!event.group) continue;
    const best = kept.get(event.group.id);
    const own = standing(event, now);
    if (!best || own < best.standing) kept.set(event.group.id, { item, standing: own });
  }
  return items.filter((item) => {
    const { group } = eventOf(item);
    return !group || kept.get(group.id)?.item === item;
  });
}
