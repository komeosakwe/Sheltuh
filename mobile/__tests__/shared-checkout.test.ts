import {
  assignPoster,
  BUYER_NAME_MAX,
  buyerNameError,
  calculateOrderSummary,
  CHECKOUT_KEY_TTL_MS,
  CHECKOUT_PAY_MINUTES,
  checkoutTimeUpBody,
  clockOffsetMs,
  countdownAnnouncement,
  createCheckoutAttempts,
  DETAILS_NOTICE,
  formatAudExact,
  formatCountdown,
  formatEventWhen,
  formatHoldDeadline,
  FREE_TICKETS_LIMIT_TEXT,
  freeTicketsIn,
  localDeadline,
  MAX_FREE_TICKETS_PER_ORDER,
  ownLimit,
  QR_QUIET_ZONE_MODULES,
  stepperLimit,
  sumOrderSummaries,
  ticketQrLabel,
  ticketQrSvgPath,
  ticketQrSymbol,
  type TicketType,
} from "~/shared";

/**
 * The checkout's and the ticket's shared web code (mobile/shared-modules.json) runs in the app's toolchain (Babel,
 * as Metro bundles it) and gives the web's answers. The web's own tests cover each rule in full; these check that
 * they came through whole.
 */

// The web's pinned matrix for 7KQM-2HXD (tests/ticket-qr.test.ts), which decodes to `SH1:7KQM-2HXD` with ZXing.
const GOLDEN_7KQM_2HXD = [
  "#######...##.#.##.#######",
  "#.....#...#.....#.#.....#",
  "#.###.#...#.#...#.#.###.#",
  "#.###.#..####.##..#.###.#",
  "#.###.#.#.##.#.##.#.###.#",
  "#.....#..#.##.#...#.....#",
  "#######.#.#.#.#.#.#######",
  "........##..##.##........",
  "..##..###.#########.#....",
  "##..#.....#....##.#.##.#.",
  "...##.#.#.##..##.#....###",
  ".#...#.##..#.###.....##..",
  ".###..#######..##.#.....#",
  "..####.#...##.#..#.#.....",
  ".#..#.#.##..#.#..##.##.##",
  "#.##.#..#....###......##.",
  "..#...##..##.#..#####.#.#",
  "........#..#.#..#...###..",
  "#######.##.#.#.##.#.#..#.",
  "#.....#....##.###...##.##",
  "#.###.#..#....#######.##.",
  "#.###.#.######.###..#...#",
  "#.###.#.######.###.#####.",
  "#.....#......####...#.#.#",
  "#######..#.###.#.###..#.#",
];

describe("the ticket QR on the phone", () => {
  it("is the web's symbol, module for module, with the centre cleared for the ü (rows and columns 9 to 15)", () => {
    const symbol = ticketQrSymbol("7KQM-2HXD");
    expect(symbol).not.toBeNull();
    if (!symbol) return;
    expect(symbol.logo).toEqual({ start: 9, size: 7 });
    expect(symbol.mark).toEqual({ start: 10, size: 5 });
    const cleared = GOLDEN_7KQM_2HXD.map((row, y) =>
      [...row].map((cell, x) => (x >= 9 && x <= 15 && y >= 9 && y <= 15 ? "." : cell)).join(""),
    );
    expect(symbol.matrix.map((row) => row.map((dark) => (dark ? "#" : ".")).join(""))).toEqual(cleared);
  });

  it("draws as one SVG path inside a quiet zone, and is no QR for anything but a real code", () => {
    const symbol = ticketQrSymbol("7KQM-2HXD");
    if (!symbol) throw new Error("no symbol");
    const { d, size } = ticketQrSvgPath(symbol.matrix);
    expect(size).toBe(25 + QR_QUIET_ZONE_MODULES * 2);
    expect(d.startsWith("M4 4h7v1h-7z")).toBe(true);
    expect(ticketQrLabel("7KQM-2HXD")).toBe("QR code for ticket 7KQM-2HXD");
    for (const bad of ["", "7kqm-2hxd", "SH1:7KQM-2HXD", "7KQM2HXD"]) expect(ticketQrSymbol(bad)).toBeNull();
  });
});

describe("the checkout's rules", () => {
  it("counts down to the server's deadline on the server's clock", () => {
    // The phone's clock is 30 s behind the server's: the deadline moves 30 s earlier on the phone's clock.
    const received = Date.parse("2026-12-12T09:59:30.000Z");
    const offset = clockOffsetMs("2026-12-12T10:00:00.000Z", received);
    expect(offset).toBe(30_000);
    expect(localDeadline("2026-12-12T10:15:00.000Z", offset)).toBe(Date.parse("2026-12-12T10:14:30.000Z"));
    expect(formatCountdown(CHECKOUT_PAY_MINUTES * 60_000 + 5_000)).toBe("15:00");
    expect(formatCountdown(61_001)).toBe("01:02");
    expect(countdownAnnouncement(60_500, 59_000)).toBe("1 minute left to complete your order.");
  });

  it("checks the buyer's name and says who sees it", () => {
    expect(buyerNameError("  ")).toBe("Enter your name.");
    expect(buyerNameError("x".repeat(BUYER_NAME_MAX + 1))).toBe(`Use ${BUYER_NAME_MAX} characters or fewer.`);
    expect(buyerNameError("Alex Doe")).toBeNull();
    expect(DETAILS_NOTICE).toMatch(/organiser/);
  });

  it("prices and limits a basket as the web does", () => {
    const ga: TicketType = { id: "ga", name: "GA", priceCents: 2300, feePolicy: "buyer-pays", quantityAvailable: 100 };
    const free: TicketType = { id: "free", name: "Free", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 };
    const group: TicketType = { id: "four", name: "Group of 4", priceCents: 8000, feePolicy: "organiser-absorbs", quantityAvailable: 100, admits: 4 };
    expect(ownLimit(ga)).toBe(8);
    expect(ownLimit(group)).toBe(5);
    expect(freeTicketsIn([ga, free], { ga: 2, free: 3 })).toBe(3);
    expect(MAX_FREE_TICKETS_PER_ORDER).toBe(4);
    const total = sumOrderSummaries([calculateOrderSummary(2300, 2, "buyer-pays"), calculateOrderSummary(8000, 1, "organiser-absorbs")]);
    expect(total).toEqual({ subtotalCents: 12600, buyerFeeCents: 376, totalCents: 12976 });
  });

  it("words a hold's end and time's up as the web does", () => {
    expect(formatHoldDeadline("2026-12-12T09:31:00.000Z", "Australia/Melbourne")).toBe("8:31 pm Melbourne time");
    expect(checkoutTimeUpBody(false)).toBe("Your order wasn’t placed and you haven’t been charged.");
  });

  it("makes checkout attempts with the uuid and error reader it's given", async () => {
    let n = 0;
    const attempts = createCheckoutAttempts({
      randomUUID: () => `key-${++n}`,
      apiFailureOf: (err) => (err instanceof Error && err.message === "refused" ? { status: 400, body: { code: "x" } } : null),
    });
    const seen: string[] = [];
    await expect(attempts.run("e", { a: 1 }, async (key) => (seen.push(key), "ok"))).resolves.toBe("ok");
    await expect(
      attempts.run("e", { a: 1 }, async (key) => {
        seen.push(key);
        throw new Error("refused");
      }),
    ).rejects.toThrow("refused");
    // A success ends the attempt: the next press is a new one, with a new key.
    expect(seen).toEqual(["key-1", "key-2"]);
    expect(attempts.currentKey("e")).toBeUndefined();
    expect(attempts.errorCode(new Error("refused"))).toBe("x");
    expect(CHECKOUT_KEY_TTL_MS).toBe(15 * 60_000);
  });
});

describe("the panel's and Tickets' shared helpers", () => {
  it("limits steppers as the web's ticket selector does", () => {
    const ga: TicketType = { id: "ga", name: "GA", priceCents: 2300, feePolicy: "buyer-pays", quantityAvailable: 100 };
    const free: TicketType = { id: "free", name: "Free", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 };
    const kids: TicketType = { id: "kids", name: "Kids", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 };
    expect(stepperLimit(ga, [ga, free, kids], { free: 4 })).toEqual({ cap: 8, reason: "Up to 8 per booking." });
    expect(stepperLimit(free, [ga, free, kids], { kids: 3 })).toEqual({ cap: 1, reason: FREE_TICKETS_LIMIT_TEXT });
    expect(FREE_TICKETS_LIMIT_TEXT).toBe("Up to 4 free tickets per booking.");
  });

  it("formats exact totals, an event's when and a poster as the web does", () => {
    expect(formatAudExact(5188)).toBe("A$51.88");
    expect(formatAudExact(2400)).toBe("A$24.00");
    expect(formatEventWhen("2026-11-21T12:00:00.000Z", "2026-11-21T15:00:00.000Z", "Australia/Perth", "WA")).toMatch(/Perth time$/);
    expect(assignPoster("event-7")).toEqual(assignPoster("event-7"));
  });
});
