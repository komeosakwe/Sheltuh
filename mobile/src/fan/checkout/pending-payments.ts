import { isOrderId } from "~/api/checkout";
import type { EncryptedStorage } from "~/auth/encrypted-storage";

/**
 * The paid orders this phone started and hasn't seen settled, so one whose payment was under way when the app was
 * killed is looked up at the next launch (PendingPaymentCheck.tsx). An order id is a credential, so they're in their
 * own encrypted storage (pending-device.ts), for one account only: another account's are dropped unread, and every
 * sign-out wipes them (src/auth/account-data.ts). Never a card, a client secret or an amount.
 *
 * Operations run in turn. A write passes the `epoch()` it read when its checkout began: one from before a wipe is
 * dropped, so a slow answer can't put a signed-out account's order back.
 */
export interface PendingPayment {
  orderId: string;
  eventId: string;
  /** For the words at the next launch. */
  eventTitle: string;
  account: string;
  /** The buyer chose Leave: only said if it was paid after all. */
  left?: boolean;
  /** "Show me as going" was on at Pay: the buyer joins Who's Going once it's paid (left out: it was off, or an older app's record). */
  showGoing?: boolean;
}

export interface PendingPayments {
  epoch(): number;
  /** Adds it, or replaces the one with its order id. */
  save(payment: PendingPayment, since: number): Promise<void>;
  /** The account's, oldest first. */
  list(account: string): Promise<PendingPayment[]>;
  /** Settled: forgotten. */
  remove(orderId: string): Promise<void>;
  wipe(): Promise<void>;
}

const NAME = "sheltuh.pending-payments.v1";
/** The newest kept: more than a few unsettled at once isn't a real buyer. */
const MOST = 5;

function isPending(value: unknown): value is PendingPayment {
  if (typeof value !== "object" || value === null) return false;
  const text = (key: string) => typeof Reflect.get(value, key) === "string";
  return isOrderId(Reflect.get(value, "orderId")) && text("eventId") && text("eventTitle") && text("account");
}

export function createPendingPayments(storage: EncryptedStorage): PendingPayments {
  let tail: Promise<unknown> = Promise.resolve();
  let wipes = 0;
  function inTurn<T>(operation: () => Promise<T>): Promise<T> {
    const run = tail.then(operation);
    // The next operation runs whatever this one did; this one's failure is its own caller's.
    tail = run.catch(() => undefined);
    return run;
  }
  async function read(): Promise<PendingPayment[]> {
    const raw = await storage.getItem(NAME);
    if (raw === null) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(isPending) : [];
    } catch {
      // Damaged: the same as none.
      return [];
    }
  }
  async function write(payments: PendingPayment[]): Promise<void> {
    if (payments.length === 0) await storage.removeItem(NAME);
    else await storage.setItem(NAME, JSON.stringify(payments.slice(-MOST)));
  }
  return {
    epoch: () => wipes,
    save: (payment, since) =>
      inTurn(async () => {
        if (since !== wipes) return;
        const others = (await read()).filter((other) => other.account === payment.account && other.orderId !== payment.orderId);
        await write([...others, payment]);
      }),
    list: (account) =>
      inTurn(async () => {
        const all = await read();
        const mine = all.filter((payment) => payment.account === account);
        if (mine.length < all.length) await write(mine);
        return mine;
      }),
    remove: (orderId) =>
      inTurn(async () => {
        const all = await read();
        const rest = all.filter((payment) => payment.orderId !== orderId);
        if (rest.length < all.length) await write(rest);
      }),
    wipe: () => {
      wipes += 1;
      return inTurn(() => storage.wipe());
    },
  };
}
