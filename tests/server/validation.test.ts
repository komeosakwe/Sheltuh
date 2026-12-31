import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/server/http";
import {
  fail,
  MAX_TICKET_DESCRIPTION_LENGTH,
  MAX_TICKET_TYPES,
  optionalUrl,
  requireCategories,
  requireCategory,
  requireEmail,
  DST_GAP_MESSAGE,
  requireLocalDateTime,
  requireMelbourneDateTime,
  requireString,
  requireTicketTypes,
  slugify,
} from "@/lib/server/validation";

describe("requireString", () => {
  it("trims and accepts a non-empty string", () => {
    const errors: Record<string, string> = {};
    expect(requireString("  hello  ", "field", errors)).toBe("hello");
    expect(errors.field).toBeUndefined();
  });

  it("rejects empty/whitespace-only input", () => {
    const errors: Record<string, string> = {};
    requireString("   ", "field", errors);
    expect(errors.field).toBeDefined();
  });

  it("rejects input over the max length", () => {
    const errors: Record<string, string> = {};
    requireString("x".repeat(10), "field", errors, 5);
    expect(errors.field).toMatch(/5 characters/);
  });
});

describe("requireEmail", () => {
  it("accepts a valid email", () => {
    const errors: Record<string, string> = {};
    expect(requireEmail("a@b.com", "email", errors)).toBe("a@b.com");
    expect(errors.email).toBeUndefined();
  });

  it("rejects a malformed email", () => {
    const errors: Record<string, string> = {};
    requireEmail("not-an-email", "email", errors);
    expect(errors.email).toBeDefined();
  });
});

describe("requireCategories / requireCategory", () => {
  it("accepts known categories and rejects unknown ones", () => {
    const errors: Record<string, string> = {};
    expect(requireCategories(["live-music", "art"], "categories", errors)).toEqual(["live-music", "art"]);
    expect(errors.categories).toBeUndefined();

    const errors2: Record<string, string> = {};
    requireCategories(["not-a-category"], "categories", errors2);
    expect(errors2.categories).toBeDefined();
  });

  it("requires at least one category", () => {
    const errors: Record<string, string> = {};
    requireCategories([], "categories", errors);
    expect(errors.categories).toBeDefined();
  });

  it("requireCategory rejects a non-string / unknown value", () => {
    const errors: Record<string, string> = {};
    requireCategory("nope", "category", errors);
    expect(errors.category).toBeDefined();
  });
});

describe("optionalUrl", () => {
  it("allows an empty value", () => {
    const errors: Record<string, string> = {};
    expect(optionalUrl(undefined, "url", errors)).toBeUndefined();
    expect(errors.url).toBeUndefined();
  });

  it("accepts a valid https URL", () => {
    const errors: Record<string, string> = {};
    expect(optionalUrl("https://example.com", "url", errors)).toBe("https://example.com");
  });

  it("rejects a non-http(s) or malformed URL", () => {
    const errors: Record<string, string> = {};
    optionalUrl("not a url", "url", errors);
    expect(errors.url).toBeDefined();

    const errors2: Record<string, string> = {};
    optionalUrl("ftp://example.com", "url", errors2);
    expect(errors2.url).toBeDefined();
  });

  it.each([
    "http://example.com",
    "HTTP://example.com",
    "https://user@example.com",
    "https://user:pw@example.com",
    "https://@example.com",
    "https://example.com@evil.example",
    "https://evil.example\\@example.com",
    "https://exa mple.com",
    "https://example.com/\u0000",
    "https://example.com/​",
    "https://example.com/‮",
    "https://example.com/a\nb",
  ])("rejects %j as a new value", (value) => {
    const errors: Record<string, string> = {};
    expect(optionalUrl(value, "url", errors)).toBeUndefined();
    expect(errors.url).toBeDefined();
  });

  it("keeps the stored value sent back unchanged (an http:// one included), but only that value", () => {
    const errors: Record<string, string> = {};
    expect(optionalUrl(" http://legacy.example ", "url", errors, { current: "http://legacy.example" })).toBe(
      "http://legacy.example",
    );
    expect(errors.url).toBeUndefined();
    optionalUrl("http://legacy.example/other", "url", errors, { current: "http://legacy.example" });
    expect(errors.url).toMatch(/https:\/\//);
  });

  it("accepts '@' outside the host", () => {
    const errors: Record<string, string> = {};
    expect(optionalUrl("https://medium.com/@static", "url", errors)).toBe("https://medium.com/@static");
    expect(optionalUrl("https://example.com/?a=b@c", "url", errors)).toBe("https://example.com/?a=b@c");
    expect(errors.url).toBeUndefined();
  });
});

describe("requireMelbourneDateTime", () => {
  it("converts a valid date/time pair to a UTC ISO instant", () => {
    const errors: Record<string, string> = {};
    expect(requireMelbourneDateTime({ date: "2026-09-25", time: "20:00" }, "start", errors)).toBe(
      "2026-09-25T10:00:00.000Z",
    );
    expect(errors.start).toBeUndefined();
  });

  it("rejects a missing or malformed date/time", () => {
    const errors: Record<string, string> = {};
    requireMelbourneDateTime({ date: "25-09-2026", time: "20:00" }, "start", errors);
    expect(errors.start).toBeDefined();

    const errors2: Record<string, string> = {};
    requireMelbourneDateTime(undefined, "start", errors2);
    expect(errors2.start).toBeDefined();
  });
});

describe("requireLocalDateTime", () => {
  it("reads the pair in the zone given", () => {
    const errors: Record<string, string> = {};
    expect(requireLocalDateTime({ date: "2026-09-25", time: "20:00" }, "start", errors, "Australia/Perth")).toBe(
      "2026-09-25T12:00:00.000Z",
    );
    expect(requireLocalDateTime({ date: "2026-09-25", time: "20:00" }, "start", errors, "Australia/Eucla")).toBe(
      "2026-09-25T11:15:00.000Z",
    );
    expect(errors).toEqual({});
  });

  it("says why a time the clocks skip is refused, and a bad date is just invalid", () => {
    const gap: Record<string, string> = {};
    expect(requireLocalDateTime({ date: "2026-10-04", time: "02:30" }, "start", gap, "Australia/Sydney")).toBeUndefined();
    expect(gap).toEqual({ start: DST_GAP_MESSAGE });
    // Lord Howe's half-hour jump: 2:00 – 2:29 am never happen.
    const lordHowe: Record<string, string> = {};
    requireLocalDateTime({ date: "2026-10-04", time: "02:15" }, "end", lordHowe, "Australia/Lord_Howe");
    expect(lordHowe).toEqual({ end: DST_GAP_MESSAGE });
    expect(requireLocalDateTime({ date: "2026-10-04", time: "02:30" }, "end", lordHowe, "Australia/Lord_Howe")).toBe(
      "2026-10-03T15:30:00.000Z",
    );

    const invalid: Record<string, string> = {};
    requireLocalDateTime({ date: "2026-02-30", time: "10:00" }, "start", invalid, "Australia/Perth");
    requireLocalDateTime({ date: "2026-02-01", time: "24:00" }, "end", invalid, "Australia/Perth");
    expect(invalid).toEqual({ start: "Enter a valid date and time.", end: "Enter a valid date and time." });
  });

  it("requireMelbourneDateTime is it in Melbourne", () => {
    const errors: Record<string, string> = {};
    expect(requireMelbourneDateTime({ date: "2026-10-04", time: "02:30" }, "start", errors)).toBeUndefined();
    expect(errors).toEqual({ start: DST_GAP_MESSAGE });
  });
});

describe("requireTicketTypes", () => {
  it("allows free tickets and paid tickets from A$1.00, but nothing in between", () => {
    const priced = (priceCents: number) => {
      const errors: Record<string, string> = {};
      requireTicketTypes(
        [{ name: "GA", priceCents, feePolicy: "organiser-absorbs", quantityAvailable: 10 }],
        "ticketTypes",
        errors,
      );
      return errors["ticketTypes[0].priceCents"];
    };
    expect(priced(0)).toBeUndefined();
    expect(priced(100)).toBeUndefined();
    // A$0.50 would carry a A$0.53 organiser-absorbed fee — more than the payment.
    expect(priced(50)).toMatch(/at least A\$1\.00/);
    expect(priced(99)).toMatch(/at least A\$1\.00/);
  });

  it("bounds the description (300) and the number of ticket types (20)", () => {
    const tier = (description?: string) => ({
      name: "GA",
      priceCents: 0,
      feePolicy: "organiser-absorbs",
      quantityAvailable: 10,
      description,
    });
    const check = (value: unknown) => {
      const errors: Record<string, string> = {};
      const result = requireTicketTypes(value, "ticketTypes", errors);
      return { errors, result };
    };
    expect(MAX_TICKET_DESCRIPTION_LENGTH).toBe(300);
    expect(check([tier("x".repeat(300))]).errors).toEqual({});
    expect(check([tier(`  ${"x".repeat(300)}  `)]).errors).toEqual({});
    expect(check([tier("x".repeat(301))]).errors).toEqual({
      "ticketTypes[0].description": "Must be 300 characters or fewer.",
    });
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ ...tier(), id: `t${i}` }));
    expect(check(many(MAX_TICKET_TYPES)).errors).toEqual({});
    const over = check(many(MAX_TICKET_TYPES + 1));
    expect(over.errors).toEqual({ ticketTypes: "Add at most 20 ticket types." });
    expect(over.result).toEqual([]);
  });

  it("accepts a valid ticket type list", () => {
    const errors: Record<string, string> = {};
    const result = requireTicketTypes(
      [{ name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 }],
      "ticketTypes",
      errors,
    );
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("GA");
    expect(result[0].id).toBeTruthy();
    expect(errors.ticketTypes).toBeUndefined();
  });

  it("requires at least one ticket type", () => {
    const errors: Record<string, string> = {};
    requireTicketTypes([], "ticketTypes", errors);
    expect(errors.ticketTypes).toBeDefined();
  });

  it("rejects a ticket type with a negative price or non-integer quantity", () => {
    const errors: Record<string, string> = {};
    requireTicketTypes(
      [{ name: "GA", priceCents: -100, feePolicy: "buyer-pays", quantityAvailable: 1.5 }],
      "ticketTypes",
      errors,
    );
    expect(Object.keys(errors).some((k) => k.includes("priceCents"))).toBe(true);
    expect(Object.keys(errors).some((k) => k.includes("quantityAvailable"))).toBe(true);
  });

  it("rejects an invalid feePolicy", () => {
    const errors: Record<string, string> = {};
    requireTicketTypes(
      [{ name: "GA", priceCents: 100, feePolicy: "someone-else-pays", quantityAvailable: 1 }],
      "ticketTypes",
      errors,
    );
    expect(Object.keys(errors).some((k) => k.includes("feePolicy"))).toBe(true);
  });

  it("rejects duplicate ticket IDs with a useful error naming the duplicate", () => {
    const errors: Record<string, string> = {};
    const result = requireTicketTypes(
      [
        { id: "dup-1", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
        { id: "dup-1", name: "VIP", priceCents: 5500, feePolicy: "organiser-absorbs", quantityAvailable: 20 },
      ],
      "ticketTypes",
      errors,
    );
    expect(result).toEqual([]);
    expect(errors.ticketTypes).toBeDefined();
    expect(errors.ticketTypes).toMatch(/dup-1/);
  });

  it("rejects three ticket types where only two collide", () => {
    const errors: Record<string, string> = {};
    requireTicketTypes(
      [
        { id: "a", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
        { id: "b", name: "VIP", priceCents: 5500, feePolicy: "organiser-absorbs", quantityAvailable: 20 },
        { id: "a", name: "Early bird", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 10 },
      ],
      "ticketTypes",
      errors,
    );
    expect(errors.ticketTypes).toMatch(/^Ticket types must have unique IDs \(duplicated: a\)/);
  });

  it("preserves distinct, client-supplied IDs unchanged (stable across edits)", () => {
    const errors: Record<string, string> = {};
    const result = requireTicketTypes(
      [
        { id: "existing-ga", name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
        { id: "existing-vip", name: "VIP", priceCents: 5500, feePolicy: "organiser-absorbs", quantityAvailable: 20 },
      ],
      "ticketTypes",
      errors,
    );
    expect(errors.ticketTypes).toBeUndefined();
    expect(result.map((t) => t.id)).toEqual(["existing-ga", "existing-vip"]);
    // Each ticket type's own fields stay independent of the other's.
    expect(result[0].quantityAvailable).toBe(100);
    expect(result[1].quantityAvailable).toBe(20);
    expect(result[0].priceCents).toBe(3000);
    expect(result[1].priceCents).toBe(5500);
  });

  it("mints distinct fresh IDs for multiple tickets that supply none", () => {
    const errors: Record<string, string> = {};
    const result = requireTicketTypes(
      [
        { name: "GA", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 100 },
        { name: "VIP", priceCents: 5500, feePolicy: "organiser-absorbs", quantityAvailable: 20 },
      ],
      "ticketTypes",
      errors,
    );
    expect(errors.ticketTypes).toBeUndefined();
    expect(result[0].id).not.toBe(result[1].id);
  });

  it("opensAfterPrevious: absent stays absent, a boolean is kept, true on the first ticket or a non-boolean is an error", () => {
    const tier = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      name: id,
      priceCents: 0,
      feePolicy: "buyer-pays",
      quantityAvailable: 5,
      ...extra,
    });
    const run = (value: unknown[]) => {
      const errors: Record<string, string> = {};
      return { result: requireTicketTypes(value, "ticketTypes", errors), errors };
    };

    const kept = run([tier("a"), tier("b", { opensAfterPrevious: true }), tier("c", { opensAfterPrevious: false })]);
    expect(kept.errors).toEqual({});
    expect(kept.result.map((t) => t.opensAfterPrevious)).toEqual([undefined, true, false]);
    expect(kept.result[0]).not.toHaveProperty("opensAfterPrevious");

    // The read-only opensAfter an editor echoes back from a record is dropped.
    const echoed = run([tier("a"), tier("b", { opensAfterPrevious: true, opensAfter: { ticketTypeId: "a", name: "a" } })]);
    expect(echoed.result[1]).not.toHaveProperty("opensAfter");

    expect(run([tier("a", { opensAfterPrevious: true }), tier("b")]).errors).toEqual({
      "ticketTypes[0].opensAfterPrevious": expect.stringMatching(/nothing above/),
    });
    expect(run([tier("a", { opensAfterPrevious: false }), tier("b")]).errors).toEqual({});
    for (const bad of ["true", 1, null, {}]) {
      expect(run([tier("a"), tier("b", { opensAfterPrevious: bad })]).errors).toEqual({
        "ticketTypes[1].opensAfterPrevious": "Must be true or false.",
      });
    }
  });
});

describe("requireTicketTypes: group tickets (admits)", () => {
  const tier = (extra: Record<string, unknown> = {}) => ({
    id: "g",
    name: "Group of 4",
    priceCents: 12000,
    feePolicy: "buyer-pays",
    quantityAvailable: 12,
    ...extra,
  });
  const run = (value: unknown[], options?: Parameters<typeof requireTicketTypes>[3]) => {
    const errors: Record<string, string> = {};
    return { result: requireTicketTypes(value, "ticketTypes", errors, options), errors };
  };

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "1");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("absent stays absent (the stored value is kept), a whole number from 1 to 10 is kept", () => {
    expect(run([tier()]).result[0]).not.toHaveProperty("admits");
    expect(run([tier({ admits: 4 })]).result[0].admits).toBe(4);
    expect(run([tier({ admits: 1 })]).result[0].admits).toBe(1);
    expect(run([tier({ admits: 10, quantityAvailable: 30 })]).errors).toEqual({});
  });

  it("refuses anything else", () => {
    for (const bad of [0, 11, -2, 2.5, "4", null, true, {}]) {
      expect(run([tier({ admits: bad })]).errors).toEqual({
        "ticketTypes[0].admits": "People per ticket must be a whole number from 1 to 10.",
      });
    }
  });

  it("a group ticket is paid, and its quantity (in people) a multiple of it", () => {
    expect(run([tier({ admits: 4, priceCents: 0 })]).errors).toEqual({
      "ticketTypes[0].admits": "A group ticket can't be free. Set a price, or admit one person.",
    });
    expect(run([tier({ admits: 4, quantityAvailable: 10 })]).errors).toEqual({
      "ticketTypes[0].quantityAvailable": "A ticket for 4 people needs a quantity that's a multiple of 4.",
    });
    // A single free ticket of any quantity is untouched.
    expect(run([tier({ admits: 1, priceCents: 0, quantityAvailable: 7 })]).errors).toEqual({});
  });

  it("while group tickets are off, only the value a tier already has is accepted", () => {
    vi.stubEnv("NEXT_PUBLIC_GROUP_TICKETS", "");
    expect(run([tier({ admits: 4 })]).errors).toEqual({ "ticketTypes[0].admits": "Group tickets aren't available yet." });
    expect(run([tier({ admits: 4 })], { storedAdmits: new Map([["g", 4]]) }).errors).toEqual({});
    expect(run([tier({ admits: 2 })], { storedAdmits: new Map([["g", 4]]) }).errors).toEqual({
      "ticketTypes[0].admits": "Group tickets aren't available yet.",
    });
    // Admits 1, and absent, are fine whatever the flag says.
    expect(run([tier({ admits: 1 })]).errors).toEqual({});
    expect(run([tier()]).errors).toEqual({});
  });
});

describe("slugify", () => {
  it("lowercases, strips punctuation and hyphenates", () => {
    expect(slugify("Neon Static: After Dark!")).toBe("neon-static-after-dark");
  });

  it("truncates to 80 characters", () => {
    expect(slugify("x".repeat(200)).length).toBeLessThanOrEqual(80);
  });

  // The events.slug check: lowercase words joined by single hyphens.
  const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

  it("never ends in a hyphen when the cut at 80 lands on a word break", () => {
    // 79 letters, then a space: the 80th character of the hyphenated slug is "-".
    const slug = slugify(`${"a".repeat(79)} bcd`);
    expect(slug).toBe("a".repeat(79));
    expect(slug).toMatch(SLUG);
  });

  it("keeps a slug of exactly 80 characters whole, and cuts one character longer to 80", () => {
    expect(slugify("a".repeat(80))).toBe("a".repeat(80));
    expect(slugify(`${"a".repeat(39)} ${"b".repeat(40)}`)).toBe(`${"a".repeat(39)}-${"b".repeat(40)}`);
    expect(slugify(`${"a".repeat(40)} ${"b".repeat(40)}`)).toBe(`${"a".repeat(40)}-${"b".repeat(39)}`);
  });

  it("cuts after the punctuation runs collapse, so a long run at the cut still leaves no hyphen", () => {
    const slug = slugify(`${"a".repeat(79)} — !!! ${"b".repeat(60)}`);
    expect(slug).toBe("a".repeat(79));
    expect(slug).toMatch(SLUG);
  });

  it("drops leading and trailing punctuation, and leading punctuation doesn't count towards the 80", () => {
    expect(slugify("  ...Neon Static!!!  ")).toBe("neon-static");
    expect(slugify(`... ${"a".repeat(80)} !!!`)).toBe("a".repeat(80));
  });

  it("is empty for a title with no letters or digits (the caller supplies a fallback)", () => {
    expect(slugify("!!! — ???")).toBe("");
    expect(slugify("🎉🎶")).toBe("");
  });

  it("folds accents and drops other scripts", () => {
    expect(slugify("Café Señor Zoë")).toBe("cafe-senor-zoe");
    expect(slugify("東京 Night")).toBe("night");
  });

  it("matches the events.slug format for every long title of words and punctuation", () => {
    const words = ["a", "bb", "ccc", "dddd", "!", "—", "Zoë", "&", "x".repeat(17)];
    for (let seed = 0; seed < 500; seed += 1) {
      let title = "";
      let n = seed;
      while (title.length < 150) {
        title += `${words[n % words.length]} `;
        n = Math.floor(n / 3) + seed + title.length;
      }
      const slug = slugify(title.slice(0, 150));
      expect(slug.length).toBeLessThanOrEqual(80);
      expect(slug).toMatch(SLUG);
    }
  });
});

describe("fail", () => {
  it("throws a 400 HttpError carrying the field errors", () => {
    try {
      fail({ title: "Enter a title." });
      throw new Error("fail() should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(HttpError);
      expect((err as HttpError).statusCode).toBe(400);
      expect((err as HttpError).fieldErrors).toEqual({ title: "Enter a title." });
    }
  });
});
