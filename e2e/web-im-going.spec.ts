import { expect, test, type Page } from "@playwright/test";
import { sampleEvents } from "@/lib/sample-events";

/**
 * The ticketless "I'm going" on a Sheltüh-ticketed event page (components/WhosGoing.tsx; docs/architecture/whos-going.md,
 * "Interested (going without a ticket)"), in a real browser with /api and Supabase Auth answered here. A signed-in
 * member whose email holds no ticket taps it; the count shows from three, apart from Who's Going's.
 */

test.describe.configure({ timeout: 90_000 });

const HOUR = 3_600_000;
const EMAIL = "sam@example.com";

interface World {
  open: boolean;
  interested: boolean;
  /** Others who tapped (the count, from three, adds the viewer's own tap). */
  others: number;
  /** PUT's answer while failing (a 503 before the migration, say). */
  failPut: number | null;
  /** Ticket holders on Who's Going (the names; the count shows from three). */
  listed: string[];
  changes: string[];
}

function session(email: string) {
  const at = Math.floor(Date.now() / 1000);
  return {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: at + 31_536_000,
    refresh_token: "r",
    user: {
      id: `u-${email}`,
      aud: "authenticated",
      role: "authenticated",
      email,
      email_confirmed_at: new Date((at - 86_400) * 1000).toISOString(),
      app_metadata: { provider: "email", providers: ["email"] },
      user_metadata: {},
      identities: [],
      created_at: new Date((at - 86_400) * 1000).toISOString(),
    },
  };
}

export async function mockImGoing(
  page: Page,
  { signedIn = true, ...start }: Partial<Omit<World, "changes">> & { signedIn?: boolean } = {},
) {
  const world: World = { open: true, interested: false, others: 3, failPut: null, listed: ["Kai A.", "Ana B.", "Jo C.", "Lee D."], changes: [], ...start };
  const sample = sampleEvents.find((e) => e.slug === "neon-static");
  if (!sample) throw new Error("no sample neon-static");
  const startsAt = new Date(Date.now() + 7 * 24 * HOUR).toISOString();
  const event = {
    organiserId: "org-demo",
    eventId: sample.id,
    slug: sample.slug,
    title: sample.title,
    description: sample.description,
    category: sample.category,
    venueName: sample.venueName,
    venueAddress: sample.venueAddress,
    suburb: sample.suburb,
    startsAt,
    endsAt: new Date(Date.parse(startsAt) + 4 * HOUR).toISOString(),
    organiserName: sample.organiserName,
    imageUrl: "/events/street-market.jpg",
    ticketTypes: sample.ticketTypes,
    soldOut: false,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
  };
  const interestedCount = () => {
    const n = world.others + (world.interested ? 1 : 0);
    return world.open && n >= 3 ? n : null;
  };
  const mine = () => ({ interested: world.open && world.interested, open: world.open });

  await page.route(/arcgisonline/, (route) => route.abort());
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (path === `/api/events/slug/${event.slug}`) return route.fulfill({ json: event });
    if (path === `/api/events/${event.eventId}/going`) {
      const count = world.listed.length;
      return route.fulfill({ json: { count: count < 3 ? 0 : count, countHidden: count < 3, closed: false, interestedCount: interestedCount() } });
    }
    if (path === `/api/events/${event.eventId}/going/attendees`) {
      const items = world.listed.map((displayName, i) => ({ attendeeId: `a${i}`, displayName, isYou: false }));
      return route.fulfill({ json: { items } });
    }
    if (path === `/api/events/${event.eventId}/going/me`) {
      if (method !== "GET") world.changes.push(`${method} going`);
      return route.fulfill({ json: { going: false, eligible: false, hasProfile: true } });
    }
    if (path === `/api/events/${event.eventId}/interested/me`) {
      if (method === "GET") return route.fulfill({ json: mine() });
      world.changes.push(`${method} interested`);
      if (method === "PUT" && world.failPut) {
        return route.fulfill({ status: world.failPut, json: { error: "This isn't available yet. Try again later.", code: "event_interest_unavailable" } });
      }
      world.interested = method === "PUT";
      return route.fulfill({ json: mine() });
    }
    if (path === "/api/profiles/me") {
      return route.fulfill({ json: { displayName: "Sam K", suspended: false, createdAt: startsAt, updatedAt: startsAt } });
    }
    if (/\/view$/.test(path)) return route.fulfill({ status: 204 });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  if (signedIn) await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session(EMAIL));
  return { world, slug: event.slug };
}

const panel = (page: Page) => page.locator("#whos-going");

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });

    test("a member without a ticket taps I'm going, sees the count move, and undoes it", async ({ page }) => {
      const { world, slug } = await mockImGoing(page, { others: 2 });
      await page.goto(`/events/${slug}`);
      const section = panel(page);
      const button = section.getByRole("button", { name: "I’m going" });
      await expect(button).toBeVisible({ timeout: 60_000 });
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(section).toContainText("Get a ticket to add your name.");
      await expect(section.getByRole("link", { name: "Get a ticket" })).toHaveAttribute("href", "#tickets");
      await expect(section).toContainText(`Tickets count when they’re booked with ${EMAIL}.`);
      await expect(section.getByRole("button", { name: "Add yourself" })).toHaveCount(0);
      // Two others: the count is withheld.
      await expect(section).not.toContainText("said they’re going");

      await button.click();
      await expect(section.getByRole("button", { name: "Going ✓" })).toBeVisible();
      await expect(section.getByRole("status")).toHaveText("You're going.");
      // Withheld before the tap, so it stays so until the next load; then it's three.
      await page.reload();
      await expect(section).toContainText("3 said they’re going", { timeout: 60_000 });
      // Who's Going's own count is apart from it, unchanged.
      await expect(section).toContainText("4 going");
      await section.getByRole("button", { name: "Going ✓" }).click();
      await expect(section.getByRole("button", { name: "I’m going" })).toBeVisible();
      await expect(section).not.toContainText("said they’re going");
      expect(world.changes).toEqual(["PUT interested", "DELETE interested"]);
    });
  });
}

test.describe("at 390", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("closed (ended, or a server before its migration): no button, the page as before", async ({ page }) => {
    const { slug } = await mockImGoing(page, { open: false });
    await page.goto(`/events/${slug}`);
    const section = panel(page);
    await expect(section).toContainText("Get a ticket to add yourself.", { timeout: 60_000 });
    await expect(section.getByRole("button", { name: "I’m going" })).toHaveCount(0);
  });

  test("a 503 on the tap takes the button away without an error", async ({ page }) => {
    const { slug } = await mockImGoing(page, { failPut: 503 });
    await page.goto(`/events/${slug}`);
    const section = panel(page);
    await section.getByRole("button", { name: "I’m going" }).click({ timeout: 60_000 });
    await expect(section.getByRole("button", { name: "I’m going" })).toHaveCount(0);
    await expect(section.getByRole("alert")).toHaveCount(0);
    await expect(section).toContainText("Get a ticket to add yourself.");
  });

  test("signed out: I'm going signs in and comes back to Who's Going", async ({ page }) => {
    const { slug } = await mockImGoing(page, { signedIn: false });
    await page.goto(`/events/${slug}`);
    const link = panel(page).getByRole("link", { name: "I’m going" });
    await expect(link).toHaveAttribute("href", `/login?next=${encodeURIComponent(`/events/${slug}#whos-going`)}`, { timeout: 60_000 });
  });
});
