import { isOrderId } from "~/api/checkout";
import type { EncryptedStorage } from "~/auth/encrypted-storage";

/**
 * Free bookings whose answer was lost, until they're settled (free-booking.ts): what was asked for, and the event's
 * orders before it. Kept across a restart of the app, or a booking that landed as it was killed would be made twice.
 * Ids, counts and the ticket type's name only: no buyer's name, email, event title or seat label. Order ids are credentials, so it's in the unsettled
 * payments' encrypted storage (pending-device.ts), for one account only, and every sign-out wipes it.
 */
export interface LostBooking {
  account: string;
  eventId: string;
  /** The basket exactly: ticket type ids and counts, and seat ids (free-booking.ts askedFor). */
  asked: string;
  /** What its order looks like in the account's tickets: how many people, and the one ticket type's name, if one. */
  people: number;
  ticketTypeName?: string;
  /** The event's orders before it; null: they couldn't be read. */
  before: string[] | null;
  /** An earlier lost request for other tickets may land too, and look the same: a new order can't be told to be this one. */
  unsure?: boolean;
  /** The checkout screen it was pressed on. In memory only (JSON leaves a symbol out): after a restart, none. */
  visit?: symbol;
}

export interface LostBookings {
  epoch(): number;
  find(account: string, eventId: string): Promise<LostBooking | undefined>;
  /** Adds it, or replaces the event's. A write from before a wipe (`since`: the epoch it began at) is dropped. */
  save(booking: LostBooking, since: number): Promise<void>;
  /** Settled: forgotten. */
  remove(account: string, eventId: string): Promise<void>;
  wipe(): Promise<void>;
}

const NAME = "sheltuh.lost-bookings.v1";
const MOST = 10;

function isLost(value: unknown): value is LostBooking {
  if (typeof value !== "object" || value === null) return false;
  const at = (key: string): unknown => Reflect.get(value, key);
  const before = at("before");
  const name = at("ticketTypeName");
  return (
    ["account", "eventId", "asked"].every((key) => typeof at(key) === "string") &&
    typeof at("people") === "number" &&
    (name === undefined || typeof name === "string") &&
    (before === null || (Array.isArray(before) && before.every(isOrderId)))
  );
}

export function createLostBookings(storage: EncryptedStorage): LostBookings {
  let tail: Promise<unknown> = Promise.resolve();
  let wipes = 0;
  // This run's own, whatever the disk does.
  const run = new Map<string, LostBooking>();
  const keyOf = (account: string, eventId: string) => `${account}:${eventId}`;

  function inTurn<T>(operation: () => Promise<T>): Promise<T> {
    const turn = tail.then(operation);
    tail = turn.catch(() => undefined);
    return turn;
  }
  async function read(account: string): Promise<LostBooking[]> {
    const raw = await storage.getItem(NAME);
    if (raw === null) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isLost).filter((booking) => booking.account === account) : [];
    } catch {
      // Damaged: the same as none.
      return [];
    }
  }
  async function write(bookings: LostBooking[]): Promise<void> {
    if (bookings.length === 0) await storage.removeItem(NAME);
    else await storage.setItem(NAME, JSON.stringify(bookings.slice(-MOST)));
  }

  return {
    epoch: () => wipes,
    find: (account, eventId) =>
      inTurn(async () => run.get(keyOf(account, eventId)) ?? (await read(account)).find((booking) => booking.eventId === eventId)),
    save: (booking, since) =>
      inTurn(async () => {
        if (since !== wipes) return;
        run.set(keyOf(booking.account, booking.eventId), booking);
        const others = (await read(booking.account)).filter((other) => other.eventId !== booking.eventId);
        await write([...others, booking]);
      }),
    remove: (account, eventId) =>
      inTurn(async () => {
        run.delete(keyOf(account, eventId));
        const all = await read(account);
        const rest = all.filter((booking) => booking.eventId !== eventId);
        if (rest.length < all.length) await write(rest);
      }),
    wipe: () => {
      wipes += 1;
      run.clear();
      return inTurn(async () => {
        run.clear();
        await storage.wipe();
      });
    },
  };
}
