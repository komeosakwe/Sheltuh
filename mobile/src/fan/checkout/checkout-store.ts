import type { Quantities } from "~/shared";

/**
 * Each event's ticket selection for the rest of the run of the app, in memory only (docs/design/app-fan-b4.md §5.2):
 * it survives leaving the event page and coming back (the sign-in round trip, the checkout modal), and is cleared
 * when an order completes. Never written to disk.
 */
const selections = new Map<string, Quantities>();

export const checkoutSelections = {
  get(eventId: string): Quantities | undefined {
    return selections.get(eventId);
  },
  set(eventId: string, quantities: Quantities): void {
    selections.set(eventId, quantities);
  },
  /** The order completed: the panel starts again from its initial quantities. */
  clear(eventId: string): void {
    selections.delete(eventId);
  },
  /** Every event's (tests). */
  clearAll(): void {
    selections.clear();
  },
};
