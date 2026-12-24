import type { EncryptedStorage } from "~/auth/encrypted-storage";
import { createLostBookings, type LostBooking } from "~/fan/checkout/lost-bookings";

const NAME = "sheltuh.lost-bookings.v1";
const data = new Map<string, string>();
const storage: EncryptedStorage = {
  getItem: async (name) => data.get(name) ?? null,
  setItem: async (name, value) => void data.set(name, value),
  removeItem: async (name) => void data.delete(name),
  wipe: async () => data.clear(),
};
const booking = (extra: Partial<LostBooking> = {}): LostBooking => ({
  account: "acct-1",
  eventId: "event-1",
  asked: "[]",
  people: 1,
  ticketTypeName: "Free entry",
  before: [`ord_${"a".repeat(32)}`],
  ...extra,
});

describe("the free bookings kept until they're settled", () => {
  beforeEach(() => data.clear());

  it("one per event, there after a restart (without the checkout it was pressed on), until it's removed", async () => {
    const visit = Symbol("checkout");
    const first = createLostBookings(storage);
    await first.save(booking({ people: 2 }), 0);
    await first.save(booking({ visit }), 0);
    await first.save(booking({ eventId: "event-2" }), 0);
    expect(await first.find("acct-1", "event-1")).toEqual(booking({ visit }));
    const restarted = createLostBookings(storage);
    expect(await restarted.find("acct-1", "event-1")).toEqual(booking());
    await restarted.remove("acct-1", "event-1");
    await restarted.remove("acct-1", "event-2");
    expect(await restarted.find("acct-1", "event-1")).toBeUndefined();
    expect(data.size).toBe(0);
  });

  it("only its own account's, and another account's go with the next one kept", async () => {
    await createLostBookings(storage).save(booking(), 0);
    const other = createLostBookings(storage);
    expect(await other.find("acct-2", "event-1")).toBeUndefined();
    await other.save(booking({ account: "acct-2" }), 0);
    expect(data.get(NAME)).not.toContain("acct-1");
  });

  it("a wipe clears them, and a save from before it is dropped", async () => {
    const bookings = createLostBookings(storage);
    const since = bookings.epoch();
    await bookings.save(booking(), since);
    await bookings.wipe();
    await bookings.save(booking(), since);
    expect(await bookings.find("acct-1", "event-1")).toBeUndefined();
    expect(data.size).toBe(0);
  });

  it("this run still knows of one the phone couldn't store", async () => {
    const bookings = createLostBookings({ ...storage, setItem: () => Promise.reject(new Error("disk full")) });
    await expect(bookings.save(booking(), 0)).rejects.toThrow("disk full");
    expect(await bookings.find("acct-1", "event-1")).toEqual(booking());
  });

  it("a damaged value is the same as none", async () => {
    data.set(NAME, "{oops");
    expect(await createLostBookings(storage).find("acct-1", "event-1")).toBeUndefined();
    data.set(NAME, JSON.stringify([booking({ before: ["../me"] })]));
    expect(await createLostBookings(storage).find("acct-1", "event-1")).toBeUndefined();
  });
});
