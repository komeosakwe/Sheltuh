import { describe, expect, it } from "vitest";
import { calculateOrderSummary } from "@/lib/fees";
import { normalisePromoCode, promoPriceCents } from "@/lib/promo-codes";

const percent = (percentOff: number) => ({ percentOff, amountOffCents: null });
const dollars = (amountOffCents: number) => ({ percentOff: null, amountOffCents });

describe("promoPriceCents", () => {
  it.each([
    ["20% off A$24.00", 2400, percent(20), 1920],
    ["33.3 cents off rounds down", 333, percent(10), 300],
    ["a half cent of discount rounds up", 1025, percent(10), 922],
    ["62 cents becomes A$1.00", 125, percent(50), 100],
    ["A$0.50 left becomes A$1.00", 500, dollars(450), 100],
    ["the whole price off in dollars is A$1.00, never free", 500, dollars(500), 100],
    ["more than the price off is A$1.00", 500, dollars(900), 100],
    ["99% off a cheap ticket is A$1.00", 500, percent(99), 100],
    ["100% off is free", 2400, percent(100), 0],
    ["100% off an A$1.00 ticket is free", 100, percent(100), 0],
  ])("%s", (_name, priceCents, discount, expected) => {
    expect(promoPriceCents({ priceCents }, discount)).toBe(expected);
  });

  it("doesn't cover a ticket it can't make cheaper", () => {
    expect(promoPriceCents({ priceCents: 100 }, percent(50))).toBeNull();
    expect(promoPriceCents({ priceCents: 100 }, dollars(1))).toBeNull();
    expect(promoPriceCents({ priceCents: 100 }, dollars(100))).toBeNull();
    expect(promoPriceCents({ priceCents: 0 }, percent(100))).toBeNull();
    expect(promoPriceCents({ priceCents: 2400 }, { percentOff: null, amountOffCents: null })).toBeNull();
  });

  it("never makes a group ticket free", () => {
    expect(promoPriceCents({ priceCents: 8000, admits: 4 }, percent(100))).toBeNull();
    expect(promoPriceCents({ priceCents: 8000, admits: 4 }, dollars(8000))).toBe(100);
    expect(promoPriceCents({ priceCents: 8000, admits: 4 }, percent(25))).toBe(6000);
    expect(promoPriceCents({ priceCents: 8000, admits: 4 }, dollars(7990))).toBe(100);
    expect(promoPriceCents({ priceCents: 8000, admits: 1 }, percent(100))).toBe(0);
  });

  it("always gives a whole price below the full one: free with 100% off only, otherwise at least A$1.00", () => {
    const wrong: unknown[] = [];
    const check = (priceCents: number, discount: ReturnType<typeof percent> | ReturnType<typeof dollars>) => {
      for (const admits of [1, 4]) {
        const price = promoPriceCents({ priceCents, admits }, discount);
        if (price === null) continue;
        const ok = Number.isInteger(price) && price < priceCents && (price >= 100 || (price === 0 && admits === 1 && discount.percentOff === 100));
        if (!ok) wrong.push({ priceCents, admits, discount, price });
      }
    };
    for (let priceCents = 1; priceCents <= 3000; priceCents += 1) {
      for (let off = 1; off <= 100; off += 1) check(priceCents, percent(off));
      for (let off = 1; off <= 3100; off += 97) check(priceCents, dollars(off));
    }
    expect(wrong).toEqual([]);
  });

  it("gives the booking fee on the discounted price", () => {
    const price = promoPriceCents({ priceCents: 2400 }, percent(20));
    expect(calculateOrderSummary(price!, 2, "buyer-pays").totalCents).toBe(4170);
    expect(calculateOrderSummary(2400, 2, "buyer-pays").totalCents).toBe(5188);
  });
});

describe("normalisePromoCode", () => {
  it("trims and upper-cases", () => {
    expect(normalisePromoCode("  early20 ")).toBe("EARLY20");
    expect(normalisePromoCode("ABC")).toBe("ABC");
    expect(normalisePromoCode("a".repeat(20))).toBe("A".repeat(20));
  });

  it("refuses anything that isn't 3 to 20 plain letters and digits", () => {
    // The last three upper-case to plain letters (SS, S and I).
    for (const typed of ["", "ab", "a".repeat(21), "EARLY 20", "EARLY-20", "ÉARLY", "STRAßE", "ſALE", "ıDEA"]) {
      expect(normalisePromoCode(typed), typed).toBeNull();
    }
  });
});
