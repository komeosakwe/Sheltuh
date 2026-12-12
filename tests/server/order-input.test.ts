import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/http";
import {
  PAYMENT_SHEET_OFF,
  parseBuyerName,
  parseCheckoutLineItems,
  parsePaymentUi,
  requirePaymentSheetDetails,
} from "@/lib/server/order-input";
import type { TicketTypeInput } from "@/lib/server/types";

const TICKET_TYPES: TicketTypeInput[] = [
  { id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
  { id: "vip", name: "VIP", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 10 },
];

describe("parseCheckoutLineItems", () => {
  it("prices, names and fee-policies every line from the event's own live ticket types — never the client", () => {
    const result = parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "ga", quantity: 2 }] }, TICKET_TYPES);
    expect(result).toEqual([
      { ticketTypeId: "ga", ticketTypeName: "General admission", unitPriceCents: 3000, feePolicy: "buyer-pays", quantity: 2 },
    ]);
  });

  it("ignores a client-submitted price/name/feePolicy on the line item", () => {
    const result = parseCheckoutLineItems(
      { lineItems: [{ ticketTypeId: "ga", quantity: 1, unitPriceCents: 1, feePolicy: "organiser-absorbs" }] },
      TICKET_TYPES,
    );
    expect(result[0].unitPriceCents).toBe(3000);
    expect(result[0].feePolicy).toBe("buyer-pays");
  });

  it("rejects an unknown ticket type id", () => {
    expect(() => parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "nope", quantity: 1 }] }, TICKET_TYPES)).toThrow(
      HttpError,
    );
  });

  it("rejects a zero or negative quantity", () => {
    expect(() => parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "ga", quantity: 0 }] }, TICKET_TYPES)).toThrow(
      HttpError,
    );
    expect(() => parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "ga", quantity: -1 }] }, TICKET_TYPES)).toThrow(
      HttpError,
    );
  });

  it("rejects a non-integer quantity", () => {
    expect(() => parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "ga", quantity: 1.5 }] }, TICKET_TYPES)).toThrow(
      HttpError,
    );
  });

  it("rejects an excessive quantity", () => {
    expect(() => parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "ga", quantity: 999 }] }, TICKET_TYPES)).toThrow(
      HttpError,
    );
  });

  it("rejects an empty lineItems array", () => {
    expect(() => parseCheckoutLineItems({ lineItems: [] }, TICKET_TYPES)).toThrow(HttpError);
  });

  it("rejects a missing lineItems field", () => {
    expect(() => parseCheckoutLineItems({}, TICKET_TYPES)).toThrow(HttpError);
  });

  it("accepts multiple distinct line items in one order", () => {
    const result = parseCheckoutLineItems(
      {
        lineItems: [
          { ticketTypeId: "ga", quantity: 2 },
          { ticketTypeId: "vip", quantity: 1 },
        ],
      },
      TICKET_TYPES,
    );
    expect(result).toHaveLength(2);
    expect(result[1].ticketTypeId).toBe("vip");
  });

  it("rejects the same ticket type on two lines, so quantities can't be split to dodge the limits", () => {
    const body = { lineItems: [{ ticketTypeId: "ga", quantity: 15 }, { ticketTypeId: "ga", quantity: 15 }] };
    try {
      parseCheckoutLineItems(body, TICKET_TYPES);
      throw new Error("expected a validation error");
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).fieldErrors).toEqual({
        "lineItems[1].ticketTypeId": "Each ticket type can only appear once per order.",
      });
    }
  });

  describe("group tickets", () => {
    const GROUP: TicketTypeInput = {
      id: "grp",
      name: "Group of 4",
      priceCents: 12000,
      feePolicy: "buyer-pays",
      quantityAvailable: 40,
      admits: 4,
    };
    const types = [...TICKET_TYPES, GROUP];

    it("snapshots admits from the event's own ticket type, only above 1", () => {
      const result = parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "grp", quantity: 2 }, { ticketTypeId: "ga", quantity: 1 }] }, types);
      expect(result).toEqual([
        { ticketTypeId: "grp", ticketTypeName: "Group of 4", unitPriceCents: 12000, feePolicy: "buyer-pays", quantity: 2, admits: 4 },
        { ticketTypeId: "ga", ticketTypeName: "General admission", unitPriceCents: 3000, feePolicy: "buyer-pays", quantity: 1 },
      ]);
      expect(result[1]).not.toHaveProperty("admits");
    });

    it("ignores an admits the client sent", () => {
      const result = parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "grp", quantity: 1, admits: 1 }, { ticketTypeId: "ga", quantity: 1, admits: 9 }] } as never, types);
      expect(result.map((l) => l.admits)).toEqual([4, undefined]);
    });

    it("caps a line at 20 people: 5 groups of 4, not 6", () => {
      expect(parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "grp", quantity: 5 }] }, types)[0].quantity).toBe(5);
      try {
        parseCheckoutLineItems({ lineItems: [{ ticketTypeId: "grp", quantity: 6 }] }, types);
        throw new Error("expected a validation error");
      } catch (err) {
        expect((err as HttpError).fieldErrors).toEqual({
          "lineItems[0].quantity": 'You can book up to 5 of "Group of 4" per order (20 people).',
        });
      }
    });
  });
});

describe("parseBuyerName", () => {
  const fieldError = (value: unknown) => {
    try {
      parseBuyerName(value);
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).statusCode).toBe(400);
      return (err as HttpError).fieldErrors?.buyerName;
    }
    throw new Error(`expected ${JSON.stringify(value)} to be refused`);
  };

  it("absent, null and empty are no name", () => {
    expect(parseBuyerName(undefined)).toBeNull();
    expect(parseBuyerName(null)).toBeNull();
    expect(parseBuyerName("")).toBeNull();
  });

  it("cleans: NFC, spaces collapsed (non-breaking ones too), trimmed", () => {
    expect(parseBuyerName("  Zoë   Smith ")).toBe("Zoë Smith");
    expect(parseBuyerName("Zoë Smith")).toBe("Zoë Smith");
    expect(parseBuyerName("Nguyễn Văn An")).toBe("Nguyễn Văn An");
    expect(parseBuyerName("李小龍")).toBe("李小龍");
    expect(parseBuyerName("Mr. Me")).toBe("Mr. Me");
    expect(parseBuyerName("O'Brien-Smith")).toBe("O'Brien-Smith");
  });

  it("counts code points: 80 pass, 81 don't (an emoji is one)", () => {
    expect(parseBuyerName("a".repeat(80))).toBe("a".repeat(80));
    expect(parseBuyerName("😀".repeat(79) + "a")).toHaveLength(79 * 2 + 1);
    expect(fieldError("a".repeat(81))).toMatch(/80 characters or fewer/);
    expect(fieldError("😀".repeat(80) + "a")).toMatch(/80 characters or fewer/);
  });

  it("refuses whitespace only, non-strings, and names with no letter or number", () => {
    expect(fieldError("   ")).toBe("Enter your name.");
    expect(fieldError(" 　")).toBe("Enter your name.");
    expect(fieldError(42)).toBe("Enter your name.");
    expect(fieldError({ first: "A" })).toBe("Enter your name.");
    expect(fieldError("---")).toMatch(/letter or number/);
    expect(fieldError("😀")).toMatch(/letter or number/);
  });

  describe("zero-width joiners", () => {
    // Built from code points so no invisible character is typed into this file.
    const ZWNJ = String.fromCodePoint(0x200c);
    const ZWJ = String.fromCodePoint(0x200d);
    const PERSIAN = (joiner: string) => `${String.fromCodePoint(0x645, 0x6cc)}${joiner}${String.fromCodePoint(0x62e, 0x648, 0x627, 0x647, 0x645)}`;
    const DEVANAGARI = (joiner: string) => `${String.fromCodePoint(0x915, 0x94d)}${joiner}${String.fromCodePoint(0x937)}`;

    it("are kept between two letters (Persian) and after a virama before a letter (Indic)", () => {
      expect(parseBuyerName(PERSIAN(ZWNJ))).toBe(PERSIAN(ZWNJ));
      expect(parseBuyerName(DEVANAGARI(ZWJ))).toBe(DEVANAGARI(ZWJ));
      expect(parseBuyerName(`Ana ${PERSIAN(ZWNJ)}`)).toBe(`Ana ${PERSIAN(ZWNJ)}`);
      expect(parseBuyerName(`a${ZWJ}b`)).toBe(`a${ZWJ}b`);
    });

    it("are refused anywhere else: leading, trailing, doubled, by a space, a digit or a symbol", () => {
      const bad = [
        `${ZWNJ}Ana`,
        `Ana${ZWNJ}`,
        `Ana${ZWJ}`,
        `a${ZWNJ}${ZWNJ}b`,
        `a${ZWNJ}${ZWJ}b`,
        `a ${ZWNJ}b`,
        `a${ZWNJ} b`,
        `a${ZWJ}1`,
        `1${ZWJ}a`,
        `a${ZWNJ}-b`,
        `${ZWJ}`,
      ];
      for (const value of bad) expect(fieldError(value), JSON.stringify(value)).toMatch(/invisible or control/);
    });

    it("don't make other invisible characters pass", () => {
      const ZWSP = String.fromCodePoint(0x200b);
      expect(fieldError(`a${ZWNJ}${ZWSP}b`)).toMatch(/invisible or control/);
      expect(fieldError(`a${ZWSP}${ZWNJ}b`)).toMatch(/invisible or control/);
    });
  });

  it("refuses control, invisible and bidi characters", () => {
    for (const bad of ["A\nB", "A\tB", "A\u0000B", "A​B", "A‮B", "A B", "A﻿B", "A­B", "AㅤB", "A⠀B"]) {
      expect(fieldError(bad), JSON.stringify(bad)).toMatch(/invisible or control/);
    }
  });

  it("refuses stacked combining marks", () => {
    expect(fieldError(`Z${"́".repeat(6)}alo`)).toMatch(/stack accents/);
  });

  it("refuses an @ and links: a name isn't contact details", () => {
    for (const bad of ["a@b.co", "@handle", "＠handle", "https://x.example", "www.example.com", "Buy at x.com", "cheap tix [dot] com"]) {
      expect(fieldError(bad), bad).toMatch(/links, email addresses or @handles/);
    }
  });
});

describe("parsePaymentUi / requirePaymentSheetDetails (the native app's checkout)", () => {
  const fieldErrorsOf = (fn: () => unknown) => {
    try {
      fn();
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      return (err as HttpError).fieldErrors;
    }
    throw new Error("expected a 400");
  };

  // Paying in the app is dark-launched (lib/server/payment-sheet-flag.ts): on for these, off where a test says so.
  beforeEach(() => {
    vi.stubEnv("APP_PAYMENT_SHEET", "1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("left out (undefined or null) is the web's form; payment_sheet is the app's", () => {
    expect(parsePaymentUi(undefined)).toBeNull();
    expect(parsePaymentUi(null)).toBeNull();
    expect(parsePaymentUi("payment_sheet")).toBe("payment_sheet");
  });

  it.each([["embedded_page"], ["Payment_Sheet"], [" payment_sheet"], [""], [0], [false], [{}]])("%j is a 400 fieldErrors.paymentUi", (value) => {
    expect(Object.keys(fieldErrorsOf(() => parsePaymentUi(value)) ?? {})).toEqual(["paymentUi"]);
  });

  it.each([[undefined], [""], ["0"], ["true"], ["on"]])("with APP_PAYMENT_SHEET=%j, payment_sheet is a 503 fieldErrors.paymentUi", (flag) => {
    vi.stubEnv("APP_PAYMENT_SHEET", flag);
    let caught: unknown;
    try {
      parsePaymentUi("payment_sheet");
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(HttpError);
    expect((caught as HttpError).statusCode).toBe(503);
    expect((caught as HttpError).message).toBe(PAYMENT_SHEET_OFF);
    expect((caught as HttpError).fieldErrors).toEqual({ paymentUi: PAYMENT_SHEET_OFF });
  });

  it("while it's off, left out is still the web's form and anything invalid is still the 400", () => {
    vi.stubEnv("APP_PAYMENT_SHEET", undefined);
    expect(parsePaymentUi(undefined)).toBeNull();
    expect(parsePaymentUi(null)).toBeNull();
    let caught: unknown;
    try {
      parsePaymentUi("embedded_page");
    } catch (err) {
      caught = err;
    }
    expect((caught as HttpError).statusCode).toBe(400);
    expect(Object.keys((caught as HttpError).fieldErrors ?? {})).toEqual(["paymentUi"]);
  });

  it("the app's checkout needs both an email and a name, reported together", () => {
    expect(() => requirePaymentSheetDetails("fan@example.com", "Zoë")).not.toThrow();
    expect(Object.keys(fieldErrorsOf(() => requirePaymentSheetDetails(null, null)) ?? {}).sort()).toEqual(["buyerEmail", "buyerName"]);
    expect(Object.keys(fieldErrorsOf(() => requirePaymentSheetDetails("fan@example.com", null)) ?? {})).toEqual(["buyerName"]);
  });
});
