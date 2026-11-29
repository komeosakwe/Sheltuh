import type { CheckInLogEntry, CheckInResult, CheckInSummary } from "~/shared";

/**
 * The door's test data, as the web's tests/test-utils/checkInFixtures.ts: 8:56 pm in Melbourne (AEDT),
 * Sat 17 Oct 2026, and a first check-in 14 minutes before.
 */
export const NOW = new Date("2026-10-17T09:56:00.000Z");
/** The event's id: a uuid, as every id the app puts in a path must be (src/api/ids.ts). */
export const EVENT_ID = "33333333-3333-4333-8333-333333333333";
export const EARLIER = "2026-10-17T09:42:00.000Z";

export const TICKET = { ticketTypeName: "General admission", ticketNumber: 2, ticketCount: 3, codeLast4: "2HXD" };

export const admitted: CheckInResult = { outcome: "admitted", checkInId: "c9", ticket: TICKET, checkedInAt: NOW.toISOString() };

export function logEntry(overrides: Partial<CheckInLogEntry> = {}): CheckInLogEntry {
  return {
    checkInId: "c1",
    result: "admitted",
    at: EARLIER,
    codeLast4: "2HXD",
    ticketTypeName: "General admission",
    undoable: true,
    ...overrides,
  };
}

export function summary(overrides: Partial<CheckInSummary> = {}): CheckInSummary {
  return {
    event: {
      eventId: EVENT_ID,
      title: "Night Market",
      startsAt: "2026-10-17T08:00:00.000Z",
      endsAt: "2026-10-17T12:00:00.000Z",
      timeZone: "Australia/Melbourne",
      state: "VIC",
    },
    checkedIn: 100,
    ticketsSold: 240,
    capacity: 300,
    byTicketType: [{ ticketTypeId: "tt1", name: "General admission", checkedIn: 100, ticketsSold: 180, capacity: 200 }],
    recent: [logEntry()],
    ...overrides,
  };
}

/** A promise you settle later. */
export function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Fake timers (and Date) from NOW; promises still settle. */
export function useDoorClock(): void {
  jest.useFakeTimers({ now: NOW, doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
}

/**
 * Lets promises settle, including work outside the microtask queue (WebCrypto runs on Node's thread pool, so
 * the store's encryption needs real turns of the event loop; setImmediate isn't faked).
 */
export async function flush(rounds = 25): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    await jest.advanceTimersByTimeAsync(0);
  }
}

/** Runs timers due within `ms` and lets promises settle. */
export async function advance(ms = 0): Promise<void> {
  await jest.advanceTimersByTimeAsync(ms);
  await flush();
}

/** uuid-shaped request ids, counted from 1. */
export function countingIds(): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  };
}
