import { describe, expect, it } from "vitest";
import { clampFreeTickets, promoDiscountCents, promoFreesOnlySome, withPromoPrices } from "@/lib/promo-basket";
import type { TicketType } from "@/lib/types";

const ticket = (id: string, priceCents: number): TicketType => ({
  id,
  name: id,
  priceCents,
  feePolicy: "buyer-pays",
  quantityAvailable: 100,
});
const GA = ticket("ga", 2400);
const VIP = ticket("vip", 6000);
const FREE = ticket("free", 0);

describe("withPromoPrices", () => {
  it("puts the server's prices on the tickets the code covers, and leaves the rest", () => {
    const priced = withPromoPrices([GA, VIP], { code: "EARLY20", prices: [{ ticketTypeId: "ga", priceCents: 1920 }] });
    expect(priced.map((t) => t.priceCents)).toEqual([1920, 6000]);
    expect(GA.priceCents).toBe(2400);
  });

  it("is the same list without a code, and never makes a ticket dearer", () => {
    const tickets = [GA, VIP];
    expect(withPromoPrices(tickets, null)).toBe(tickets);
    // The host dropped the price after the code was checked.
    expect(withPromoPrices([GA], { code: "X", prices: [{ ticketTypeId: "ga", priceCents: 2500 }] })[0].priceCents).toBe(2400);
  });
});

describe("promoDiscountCents", () => {
  it("is what comes off the tickets chosen, and 0 when the code covers none of them", () => {
    const priced = withPromoPrices([GA, VIP], { code: "EARLY20", prices: [{ ticketTypeId: "ga", priceCents: 1920 }] });
    expect(promoDiscountCents([GA, VIP], priced, { ga: 2, vip: 1 })).toBe(960);
    expect(promoDiscountCents([GA, VIP], priced, { vip: 1 })).toBe(0);
    expect(promoDiscountCents([GA, VIP], priced, {})).toBe(0);
  });
});

describe("promoFreesOnlySome", () => {
  const full = [GA, VIP, FREE];
  const priced = withPromoPrices(full, { code: "GUESTLIST", prices: [{ ticketTypeId: "ga", priceCents: 0 }] });

  it("is only for tickets the code made free, beside ones that still cost money", () => {
    expect(promoFreesOnlySome(full, priced, { ga: 1, vip: 1 })).toBe(true);
    expect(promoFreesOnlySome(full, priced, { ga: 1 })).toBe(false);
    expect(promoFreesOnlySome(full, priced, { ga: 1, free: 1 })).toBe(false);
    // Free anyway, with a paid one: that has always been fine.
    expect(promoFreesOnlySome(full, priced, { free: 1, vip: 1 })).toBe(false);
  });
});

describe("clampFreeTickets", () => {
  it("keeps 4 free tickets in all, taking the extra ones off the last types first", () => {
    const madeFree = { ...GA, priceCents: 0 };
    expect(clampFreeTickets([madeFree, FREE, VIP], { ga: 3, free: 3, vip: 5 })).toEqual({ ga: 3, free: 1, vip: 5 });
    expect(clampFreeTickets([madeFree], { ga: 9 })).toEqual({ ga: 4 });
  });

  it("is the same object when nothing has to change", () => {
    const quantities = { ga: 9, free: 4 };
    expect(clampFreeTickets([GA, FREE], quantities)).toBe(quantities);
  });
});
