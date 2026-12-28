import { expect, test, type Page } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import type { GoingAttendee } from "@/lib/api/types";
import { weekendWindow } from "@/lib/home-sections";

/**
 * In a real browser (live mode, every /api/* answered here): the home's This weekend (redesign PR 3:
 * the one EventCard, a sideways row on phones and a grid from 640px, the going count from trending)
 * and the event page's Who's going row (redesign PR 4: the count, up to five faces, no link). Events are re-timed into this weekend's window whatever day the suite runs.
 */

const HOUR = 3600_000;
const DAY = 24 * HOUR;

function weekendSlots(now: number): [number, number][] {
  const window = weekendWindow(new Date(now));
  const from = Math.max(window.start, now);
  // Late on a Sunday there's no room to start one: they're under way instead (which still counts).
  return window.end - from > 4 * HOUR
    ? [
        [from + HOUR, from + 2 * HOUR],
        [from + 2 * HOUR, from + 3 * HOUR],
      ]
    : [
        // Soonest first, as above: the first (Here & Now) started earlier.
        [now - 2 * HOUR, now + 3 * HOUR],
        [now - HOUR, now + 3 * HOUR],
      ];
}

function fixtures(now: number): PublicEvent[] {
  const [a, b] = weekendSlots(now);
  const base = {
    organiserId: "org-demo",
    description: "A night of live music.",
    category: "live-music" as const,
    organiserName: "MONTE",
    ticketingMode: "sheltuh" as const,
    externalFree: false,
    externalProvider: null,
  };
  return [
    {
      ...base,
      eventId: "evt-here-now",
      slug: "here-and-now",
      title: "Here & Now",
      venueName: "INTERCONNECT STUDIO",
      venueAddress: "16 Catherine St",
      suburb: "Coburg North",
      startsAt: new Date(a[0]).toISOString(),
      endsAt: new Date(a[1]).toISOString(),
      imageUrl: "/events/record-shop-dj.jpg",
      // A$24.00 + the booking fee (lib/fees.ts) = A$25.94.
      ticketTypes: [{ id: "hn-ga", name: "General admission", priceCents: 2400, feePolicy: "buyer-pays", quantityAvailable: 100 }],
    },
    {
      ...base,
      eventId: "evt-high-note",
      slug: "high-note-turns-3",
      title: "High Note Turns 3",
      venueName: "Northcote Theatre",
      venueAddress: "216 High St",
      suburb: "Northcote",
      startsAt: new Date(b[0]).toISOString(),
      endsAt: new Date(b[1]).toISOString(),
      ticketTypes: [
        { id: "hi-1", name: "Standing", priceCents: 6274, feePolicy: "buyer-pays", quantityAvailable: 100 },
        { id: "hi-2", name: "Seated", priceCents: 8000, feePolicy: "buyer-pays", quantityAvailable: 100 },
      ],
    },
    {
      ...base,
      eventId: "evt-later",
      slug: "later-gig",
      title: "Later Gig",
      venueName: "Gallery",
      venueAddress: "1 Smith St",
      suburb: "Fitzroy",
      startsAt: new Date(now + 9 * DAY).toISOString(),
      endsAt: new Date(now + 9 * DAY + 2 * HOUR).toISOString(),
      ticketTypes: [{ id: "l-1", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 }],
    },
    // Four more later gigs: with Later Gig, the home's featured carousel (which claims first, five at
    // most) takes these, so This weekend keeps both of its events.
    ...[10, 11, 12, 13].map((days) => ({
      ...base,
      eventId: `evt-later-${days}`,
      slug: `later-gig-${days}`,
      title: `Later Gig ${days}`,
      venueName: "Gallery",
      venueAddress: "1 Smith St",
      suburb: "Fitzroy",
      startsAt: new Date(now + days * DAY).toISOString(),
      endsAt: new Date(now + days * DAY + 2 * HOUR).toISOString(),
      ticketTypes: [{ id: `l-${days}`, name: "Entry", priceCents: 0, feePolicy: "buyer-pays" as const, quantityAvailable: 100 }],
    })),
  ];
}

const ATTENDEES: GoingAttendee[] = [
  { attendeeId: "a1", displayName: "Kofi A.", isYou: false, profileId: "p1", hasAvatar: false },
  { attendeeId: "a2", displayName: "Ama B.", isYou: false },
  { attendeeId: "a3", displayName: "Jide C.", isYou: false },
  { attendeeId: "a4", displayName: "Lena D.", isYou: false },
];

function sessionOf(now = Date.now()) {
  return {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: Math.floor(now / 1000) + 31_536_000,
    refresh_token: "r",
    user: {
      id: "u1",
      aud: "authenticated",
      role: "authenticated",
      email: "mia@example.com",
      email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
}

async function signedIn(page: Page) {
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), sessionOf());
}

/** `whosGoingOff`: the events whose host switched Who's Going off (the payload's `whosGoingShown: false`). */
async function mockApi(page: Page, { going = 42, whosGoingOff = [], eligible = false }: { going?: number; whosGoingOff?: string[]; eligible?: boolean } = {}) {
  const events = fixtures(Date.now()).map((event) =>
    whosGoingOff.includes(event.eventId) ? { ...event, whosGoingShown: false } : { ...event, whosGoingShown: true },
  );
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/events") {
      return route.fulfill({ json: { items: events, nextCursor: undefined } });
    }
    if (path === "/api/events/trending") {
      return route.fulfill({
        json: {
          items: [
            // The later five first: the carousel takes them.
            ...events.slice(2).map((event) => ({ event, label: "popular" })),
            { event: events[0], label: "going", goingCount: 42 },
            { event: events[1], label: "going", goingCount: 118 },
          ],
        },
      });
    }
    const slug = path.match(/^\/api\/events\/slug\/(.+)$/);
    if (slug) {
      const event = events.find((e) => e.slug === decodeURIComponent(slug[1]));
      return event ? route.fulfill({ json: event }) : route.fulfill({ status: 404, json: { error: "Event not found." } });
    }
    if (/\/going$/.test(path)) return route.fulfill({ json: { count: going, countHidden: going < 3, closed: false } });
    if (/\/going\/me$/.test(path)) return route.fulfill({ json: { going: false, eligible, hasProfile: true } });
    if (/\/going\/attendees$/.test(path)) return route.fulfill({ json: { items: ATTENDEES } });
    if (path === "/api/profiles/me") {
      return route.fulfill({
        json: { displayName: "Mia T.", suspended: false, createdAt: "2026-09-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z" },
      });
    }
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [] } });
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

const sidewaysOverflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test.describe("This weekend at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the dotted head with its dates, a row of 288px cards with the next peeking in, real going counts, and the card opens the event", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await mockApi(page);
    await page.goto("/");
    const section = page.getByRole("region", { name: "This weekend" });
    await expect(section).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => document.fonts.ready);
    // A real h2, the dates beside it, and See all this weekend to Nearby's weekend filter.
    await expect(section.getByRole("heading", { level: 2 })).toHaveText("This weekend");
    await expect(section.getByText(/^(?:Fri \d+( \w+)? – Sun \d+ \w+|Until Sun \d+ \w+)$/)).toBeVisible();
    const all = section.getByRole("link", { name: "See all this weekend" });
    await expect(all).toHaveAttribute("href", "/map?time=weekend&within=all");
    expect((await all.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    const cards = section.locator("[data-event-card]");
    await expect(cards).toHaveCount(2);
    const [a, b] = [await cards.nth(0).boundingBox(), await cards.nth(1).boundingBox()];
    if (!a || !b) throw new Error("cards not laid out");
    expect(Math.round(a.width)).toBe(288);
    // The next card peeks in from the right edge.
    expect(b.x).toBeLessThan(390);
    expect(b.x + b.width).toBeGreaterThan(390);

    const first = cards.first();
    await expect(first.getByRole("heading", { level: 3 })).toHaveText("Here & Now");
    await expect(first.locator("[data-card-going]")).toHaveText("42 going");
    await expect(cards.nth(1).locator("[data-card-going]")).toHaveText("118 going");
    // The app's Avatar stack: three 24px rounded squares (radius 6), never circles.
    const squares = first.locator("[data-card-faces] > *");
    await expect(squares).toHaveCount(3);
    expect(await squares.first().evaluate((el) => [el.getBoundingClientRect().width, getComputedStyle(el).borderTopLeftRadius])).toEqual([24, "6px"]);
    // The all-inclusive price labels.
    await expect(first.locator("[data-price-tag]")).toHaveText("A$25.94");
    await expect(cards.nth(1).locator("[data-price-tag]")).toHaveText("From A$67");
    await expect(first).not.toContainText(/featured/i);

    // Save (signed out: sign in, then back to save), a target named for the event.
    const save = first.getByRole("link", { name: "Sign in to save Here & Now" });
    const box = await save.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(40);
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(40);
    // Keyboard focus rings the card from its title link (a visible outline, never removed).
    const link = first.locator("[data-card-link]");
    await expect(link).toHaveAccessibleName("Here & Now");
    await link.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    expect(await first.locator("[data-card-hover]").evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);

    await link.click();
    await expect(page).toHaveURL(/\/events\/here-and-now$/, { timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Here & Now", { timeout: 30_000 });
  });
});

test.describe("This weekend: a host's Who's Going switched off", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("its card has no going row (no count, no squares, no 'Who’s going?'); the other card keeps its own", async ({ page }) => {
    await mockApi(page, { whosGoingOff: ["evt-high-note"] });
    await page.goto("/");
    const cards = page.getByRole("region", { name: "This weekend" }).locator("[data-event-card]");
    await expect(cards).toHaveCount(2, { timeout: 30_000 });
    await expect(cards.nth(0).locator("[data-card-going]")).toHaveText("42 going");
    const off = cards.nth(1);
    await expect(off.getByRole("heading", { level: 3 })).toHaveText("High Note Turns 3");
    await expect(off.locator("[data-card-going], [data-card-going-empty], [data-going-filler]")).toHaveCount(0);
    // The price still sits in the foot.
    await expect(off.locator("[data-price-tag]")).toHaveText("From A$67");
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
  });
});

// The card's width at each (the rules' Layout board): a 288px row card on phones, the grid's column above.
for (const [width, cardWidth] of [
  [320, 288],
  [1280, 264],
  [1440, 304],
] as const) {
  test.describe(`This weekend and Who's going? at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("no sideways page scroll on the home or the event page", async ({ page }) => {
      await mockApi(page);
      await page.goto("/");
      const card = page.getByRole("region", { name: "This weekend" }).locator("[data-event-card]").first();
      await expect(card).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
      expect(Math.round((await card.boundingBox())?.width ?? 0)).toBe(cardWidth);
      await page.goto("/events/here-and-now");
      // The section, at every width (the small row by the ticket panel is lg's).
      await expect(page.getByRole("region", { name: "Who's going", exact: true })).toBeVisible({ timeout: 30_000 });
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    });

    // The row by the ticket panel is lg's.
    if (width >= 1024) test("I'm going never covers the count", async ({ page }) => {
      await signedIn(page);
      await mockApi(page, { eligible: true });
      await page.goto("/events/here-and-now");
      const card = page.locator("[data-whos-going-card]");
      const button = card.getByRole("link", { name: "I’m going" });
      await expect(button).toBeVisible({ timeout: 30_000 });
      await expect(card.locator("[data-going-face]")).toHaveCount(4);
      const label = await card.locator("[data-going-count] > span").first().boundingBox();
      const action = await button.boundingBox();
      if (!label || !action) throw new Error("not laid out");
      expect(label.x + label.width <= action.x || label.y + label.height <= action.y).toBe(true);
      expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("Who's going? on the event page at 1280×900", () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("signed in: the count and the faces after the facts, above the ticket panel, with no View attendees link", async ({ page }) => {
    await signedIn(page);
    await mockApi(page);
    await page.goto("/events/here-and-now");
    // Named for screen readers "Who’s going:" and its visible first line, the count (aria-labelledby; no extra
    // heading); the row leads with the count (the redesign's event mock).
    const card = page.getByRole("region", { name: "Who’s going: 42 going" });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).not.toHaveAttribute("aria-label");
    await expect(card.getByRole("heading")).toHaveCount(0);
    await expect(card).toContainText("42 going");
    // All four names this member was sent (up to five are drawn), and no "+N".
    await expect(card.locator("[data-going-face]")).toHaveCount(4);
    await expect(card.locator("[data-going-rest]")).toHaveCount(0);
    // A face with a visible profile links to it.
    await expect(card.getByRole("link", { name: "Kofi A.’s profile" })).toHaveAttribute("href", "/members/p1");

    // In the facts' column: under them, above the price and Buy tickets.
    const box = await card.boundingBox();
    const facts = await page.locator("[data-event-facts]").boundingBox();
    const panelBox = await page.locator("[data-ticket-panel]").boundingBox();
    if (!box || !facts || !panelBox) throw new Error("not laid out");
    expect(box.y).toBeGreaterThanOrEqual(facts.y + facts.height);
    expect(panelBox.y).toBeGreaterThanOrEqual(box.y + box.height);

    // Just the faces and the words (owner, 24 Dec 2026): the names are in the panel further down.
    await expect(card.getByText("View attendees")).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Who's going", exact: true })).toHaveCount(1);
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
  });

  // The owner's report (5 Dec): the ticket page's "Add yourself to Who's Going" opened the event at its top. The page
  // loads the event after it opens, so the section wasn't there when the browser looked for #whos-going.
  test("a link to #whos-going lands on the section once the event has loaded, focused", async ({ page }) => {
    await signedIn(page);
    await mockApi(page);
    await page.goto("/events/here-and-now#whos-going");
    const section = page.locator("#whos-going");
    await expect(section).toBeFocused({ timeout: 30_000 });
    await expect(page.getByRole("region", { name: "Who's going" })).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  });

  test("signed out: the count alone, no faces or +N; under three, the filler squares and 'Who’s going?', never a number", async ({ page }) => {
    await mockApi(page);
    await page.goto("/events/here-and-now");
    const card = page.getByRole("region", { name: "Who’s going: 42 going" });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText("42 going");
    await expect(card.locator("[data-going-faces]")).toHaveCount(0);
    await expect(card.locator("[data-going-rest]")).toHaveCount(0);

    await page.unrouteAll();
    await mockApi(page, { going: 2 });
    await page.reload();
    await expect(page.getByRole("region", { name: "Who's going" })).toBeVisible({ timeout: 30_000 });
    const empty = page.getByRole("region", { name: "Who’s going?" });
    await expect(empty.locator("[data-going-empty]")).toHaveText("Who’s going?");
    await expect(empty).not.toContainText(/\d+ going/);
    await expect(empty.locator("[data-going-filler]")).toHaveCount(3);
    // Square, never round.
    expect(await empty.locator("[data-going-filler]").first().evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("8px");
  });
});

// Signed out: the squares fill the section's row below lg only; from lg the count starts at the section's own edge.
for (const { width, going } of [{ width: 1280, going: 42 }, { width: 390, going: 2 }]) {
  test(`the section signed out at ${width}px with ${going} going: nothing indented or touching`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockApi(page, { going });
    await page.goto("/events/here-and-now");
    const section = page.getByRole("region", { name: "Who's going", exact: true });
    const button = section.getByRole("link", { name: "I’m going" });
    await expect(button).toBeVisible({ timeout: 30_000 });
    const at = await button.boundingBox();
    const above = width >= 1024 ? section.getByText("42", { exact: true }) : section.locator("[data-going-filler] > *").first();
    const box = await above.boundingBox();
    if (!at || !box) throw new Error("not laid out");
    expect(Math.abs(box.x - at.x)).toBeLessThanOrEqual(1);
    expect(at.y - (box.y + box.height)).toBeGreaterThanOrEqual(16);
  });
}

test.describe("adding yourself on the event page, first time, at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  /** Someone with no Who's Going profile yet (with a ticket when there's a `ticketName`). `saved`: the names sent to be saved. */
  async function firstTimer(page: Page, ticketName?: string) {
    await signedIn(page);
    await mockApi(page);
    const saved: unknown[] = [];
    let going = false;
    const profile = () => ({ displayName: "Mia Tran", suspended: false, createdAt: "2026-12-24T00:00:00.000Z", updatedAt: "2026-12-24T00:00:00.000Z" });
    await page.route("**/api/profiles/me", (route) => {
      if (route.request().method() === "PUT") {
        saved.push(route.request().postDataJSON());
        return route.fulfill({ json: profile() });
      }
      return saved.length > 0 ? route.fulfill({ json: profile() }) : route.fulfill({ status: 404, json: { error: "No profile yet." } });
    });
    await page.route("**/api/events/*/going/me", (route) => {
      if (route.request().method() !== "GET") going = route.request().method() === "PUT";
      const hasProfile = saved.length > 0;
      return route.fulfill({ json: { going, eligible: true, hasProfile, ...(ticketName && !hasProfile ? { ticketName } : {}) } });
    });
    await page.goto("/events/here-and-now");
    const panel = page.getByRole("region", { name: "Who's going", exact: true });
    await panel.getByRole("button", { name: "I’m going" }).tap({ timeout: 30_000 });
    return { panel, saved };
  }

  test("the form takes the button's place with their ticket's name in it: tick, tap, on the list", async ({ page }) => {
    const { panel, saved } = await firstTimer(page, "Mia Tran");
    await expect(panel.getByRole("button", { name: "I’m going" })).toHaveCount(0);
    await expect(panel.getByLabel("Display name")).toHaveValue("Mia Tran");
    // Not in the name: a phone's keyboard would cover the rest.
    await expect(panel.getByLabel("Display name")).not.toBeFocused();
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);

    // The 18+ box is theirs to tick.
    await panel.getByRole("button", { name: "Show me as going" }).tap();
    await expect(panel.getByText("Confirm you're 18 or older to be shown.")).toBeVisible();
    expect(saved).toEqual([]);
    await panel.getByRole("checkbox", { name: "I’m 18 or older" }).tap();
    await panel.getByRole("button", { name: "Show me as going" }).tap();
    await expect(panel.getByRole("button", { name: "Stop showing me" })).toBeVisible();
    expect(saved).toEqual([{ displayName: "Mia Tran", adultConfirmed: true }]);
  });

  test("with no ticket's name to start from it's typed; Cancel brings the button back", async ({ page }) => {
    const { panel } = await firstTimer(page);
    await expect(panel.getByLabel("Display name")).toHaveValue("");
    await expect(panel.getByLabel("Display name")).toBeFocused();
    await panel.getByRole("button", { name: "Cancel" }).tap();
    await expect(panel.getByRole("form")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "I’m going" })).toBeFocused();
  });
});

for (const width of [390, 1440]) {
  test(`without a ticket at ${width}px: I'm going signs in, comes back to the same button, and is then one tap`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await mockApi(page);
    let going = false;
    const changes: string[] = [];
    await page.route("**/api/events/*/going/me", (route) => {
      const method = route.request().method();
      if (method !== "GET") {
        changes.push(method);
        going = method === "PUT";
      }
      return route.fulfill({ json: { going, eligible: true, hasProfile: true } });
    });
    await page.goto("/events/here-and-now");
    const panel = page.getByRole("region", { name: "Who's going", exact: true });
    // From lg the row beside the ticket panel has it too.
    const start = width >= 1024 ? page.locator("[data-whos-going-card]") : panel;
    await start.getByRole("link", { name: "I’m going" }).click({ timeout: 30_000 });
    await expect(page).toHaveURL(/\/login\?next=%2Fevents%2Fhere-and-now%23whos-going$/, { timeout: 30_000 });

    // Signed in: back where they were, with nobody added yet.
    await page.route("**/supabase-mock/auth/v1/token**", (route) => route.fulfill({ json: sessionOf() }));
    await page.getByRole("textbox", { name: "Email" }).fill("mia@example.com");
    await page.getByLabel("Password", { exact: true }).fill("a long password");
    await page.getByRole("main").getByRole("button", { name: "Continue", exact: true }).click();
    await expect(page).toHaveURL(/\/events\/here-and-now#whos-going$/, { timeout: 30_000 });
    await expect(page.locator("#whos-going")).toBeFocused({ timeout: 30_000 });
    await expect(panel.getByRole("button", { name: "I’m going" })).toBeInViewport();
    expect(changes).toEqual([]);
    await (width >= 1024 ? start.getByRole("link", { name: "I’m going" }) : panel.getByRole("button", { name: "I’m going" })).click();
    await expect(panel.getByRole("button", { name: "Stop showing me" })).toBeInViewport();
    expect(changes).toEqual(["PUT"]);
    await panel.getByRole("button", { name: "Stop showing me" }).click();
    await expect(panel.getByRole("button", { name: "I’m going" })).toBeFocused();
    expect(changes).toEqual(["PUT", "DELETE"]);
    expect(await sidewaysOverflow(page)).toBeLessThanOrEqual(0);
  });
}

for (const width of [390, 1440]) {
  test(`first time at ${width}px, the save failing: says so, and one tap finishes it`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signedIn(page);
    await mockApi(page);
    // As the API answers: no names without a profile.
    let profile: string | null = null;
    let going = false;
    const changes: string[] = [];
    await page.route("**/api/profiles/me", (route) => {
      if (route.request().method() === "PUT") {
        profile = (route.request().postDataJSON() as { displayName: string }).displayName;
        changes.push("PUT profile");
      }
      const at = "2026-09-01T00:00:00.000Z";
      return profile === null
        ? route.fulfill({ status: 404, json: { error: "No profile." } })
        : route.fulfill({ json: { displayName: profile, suspended: false, createdAt: at, updatedAt: at } });
    });
    await page.route("**/api/events/*/going/attendees*", (route) =>
      profile === null
        ? route.fulfill({ status: 403, json: { error: "Create a profile to see who's going." } })
        : route.fulfill({ json: { items: [...(going ? [{ attendeeId: "me", displayName: profile, isYou: true }] : []), ...ATTENDEES] } }),
    );
    await page.route("**/api/events/*/going/me", (route) => {
      if (route.request().method() === "PUT") {
        changes.push("PUT going");
        if (changes.filter((c) => c === "PUT going").length === 1) return route.fulfill({ status: 500, json: { error: "no" } });
        going = true;
      }
      return route.fulfill({ json: { going, eligible: true, hasProfile: profile !== null } });
    });
    await page.goto("/events/here-and-now");
    const panel = page.getByRole("region", { name: "Who's going", exact: true });
    await panel.getByRole("button", { name: "I’m going" }).click({ timeout: 30_000 });
    await panel.getByLabel("Display name").fill("Mia T.");
    await panel.getByRole("checkbox", { name: "I’m 18 or older" }).check();
    await panel.getByRole("button", { name: "Show me as going" }).click();
    await expect(panel.getByRole("alert")).toHaveText("Couldn't update that. Try again.");
    await expect(panel).not.toContainText("Verify your email");
    const again = panel.getByRole("button", { name: "I’m going" });
    await expect(again).toBeFocused();
    await again.click();
    await expect(panel.getByRole("button", { name: "Stop showing me" })).toBeVisible();
    await expect(panel.getByRole("alert")).toHaveCount(0);
    expect(changes).toEqual(["PUT profile", "PUT going", "PUT going"]);
  });
}
