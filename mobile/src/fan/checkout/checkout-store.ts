import { CHECKOUT_HOLD_MINUTES, type PromoCodeLookup, type Quantities } from "~/shared";

/**
 * Each event's ticket selection for the rest of the run of the app, in memory only (docs/design/app-fan-b4.md §5.2):
 * it survives leaving the event page and coming back (the sign-in round trip, the checkout modal), and is cleared
 * when an order completes. Never written to disk.
 */
const selections = new Map<string, Quantities>();
/** The promo code in use on each event, with the server's prices for it: kept as long as its selection. */
const promos = new Map<string, PromoCodeLookup>();

export const checkoutSelections = {
  get(eventId: string): Quantities | undefined {
    return selections.get(eventId);
  },
  set(eventId: string, quantities: Quantities): void {
    selections.set(eventId, quantities);
  },
  /** The order completed: the panel starts again from its initial quantities, with no promo code. */
  clear(eventId: string): void {
    selections.delete(eventId);
    promos.delete(eventId);
  },
  /** Every event's (tests). */
  clearAll(): void {
    selections.clear();
    promos.clear();
  },
};

export const checkoutPromos = {
  get(eventId: string): PromoCodeLookup | null {
    return promos.get(eventId) ?? null;
  },
  set(eventId: string, promo: PromoCodeLookup | null): void {
    if (promo) promos.set(eventId, promo);
    else promos.delete(eventId);
  },
};

/**
 * Checkouts being cancelled after the buyer left them, by event. An open one holds its tickets and a use of its promo
 * code, which could be the last of either: the same buyer's next code check or checkout waits for it to let go.
 */
const releasing = new Map<string, Promise<void>>();
/** When a cancel last failed, by event: its order still holds its tickets, until the hold lapses. */
const unreleased = new Map<string, number>();
/** The longest it's waited for: past that the server's own answer is the one to give. */
export const RELEASE_WAIT_MS = 8_000;

export const checkoutReleases = {
  /** `cancel`: the cancel under way. How it ends doesn't matter here. */
  add(eventId: string, cancel: Promise<unknown>): void {
    unreleased.delete(eventId);
    const settled: Promise<void> = cancel.then(
      () => undefined,
      () => {
        unreleased.set(eventId, Date.now());
      },
    );
    releasing.set(eventId, settled);
    void settled.then(() => {
      if (releasing.get(eventId) === settled) releasing.delete(eventId);
    });
  },
  /** Whether the buyer's own last checkout still holds its tickets: its cancel failed, or hasn't answered yet. */
  stillHeld(eventId: string): boolean {
    const failedAt = unreleased.get(eventId);
    return releasing.has(eventId) || (failedAt !== undefined && Date.now() - failedAt < CHECKOUT_HOLD_MINUTES * 60_000);
  },
  async settled(eventId: string): Promise<void> {
    const pending = releasing.get(eventId);
    if (!pending) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([pending, new Promise<void>((resolve) => (timer = setTimeout(resolve, RELEASE_WAIT_MS)))]);
    clearTimeout(timer);
  },
};
