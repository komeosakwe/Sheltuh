import { expect, test, type Page } from "@playwright/test";
import { sampleEvents } from "@/lib/sample-events";
import { getSampleGoing } from "@/lib/sample-going";
import { storyCardPath } from "@/lib/story-card";

/**
 * The demo as the Vercel preview runs it (playwright.config.ts, "demo"
 * project: a production build with no Supabase env). Every page is built
 * from the sample data: organiser and member names link to sample profiles,
 * and a sample member can be messaged in the page. Nothing may call the
 * app's API, so any /api/* request fails the test.
 */

/** Fails the test on any request to the app's own API. */
function noApiCalls(page: Page) {
  const calls: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/api/")) calls.push(`${request.method()} ${url.pathname}`);
  });
  return () => expect(calls).toEqual([]);
}

/** An hour before the first sample event starts: every sample is upcoming then. */
const SAMPLES_UPCOMING_AT = Math.min(...sampleEvents.map((e) => Date.parse(e.startsAt))) - 3600_000;

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const vp of [
  { width: 375, height: 740 },
  { width: 1280, height: 800 },
]) {
  test.describe(`demo at ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });

    test("an event's organiser name (the title's byline) opens the sample organiser's page, with their events", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/events/dead-letter-office");
      const link = page.locator("[data-event-organiser]").getByRole("link", { name: "Small Hours Theatre", exact: true });
      await expect(link).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/View organiser/)).toHaveCount(0);
      await link.click();

      await expect(page).toHaveURL(/\/organisers\/small-hours-theatre$/);
      await expect(page.getByRole("heading", { level: 1, name: "Small Hours Theatre" })).toBeVisible();
      await expect(page).toHaveTitle("Small Hours Theatre — Sheltüh");
      // Upcoming or past, depending on the day the suite runs: it's on the page either way.
      const eventLink = page.getByRole("link", { name: /Dead Letter Office/ }).first();
      await expect(eventLink).toHaveAttribute("href", "/events/dead-letter-office");
      await eventLink.scrollIntoViewIfNeeded();
      await expect(eventLink).toBeVisible();
      // Follow is shown, but only as unavailable in the demo.
      await expect(page.getByRole("button", { name: "Follow Small Hours Theatre" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await expect(page.getByText("Not available in this demo.")).toBeVisible();
      await noSidewaysScroll(page);
      checkNoApiCalls();
    });

    test("a sample organiser's event cards draw who's going on the server: sized squares, never a client module's undefined", async ({
      page,
    }) => {
      // The page is a server component (OrganiserProfileView → EventCard → GoingRow): GoingRow's square
      // classes once came from a "use client" module, which a server component can't dot into (the
      // squares rendered with "undefined" classes, or the page threw). The server's own HTML is checked.
      // Both hosts' events are weeks into the sample schedule (lib/sample-schedule.ts), so there's always a
      // card: a host whose only event is in its first week (Static Collective) has none by the weekend.
      for (const organiser of ["small-hours-theatre", "off-kilter-theatre-co"]) {
        const response = await page.request.get(`/organisers/${organiser}`);
        expect(response.status()).toBe(200);
        const html = await response.text();
        expect(html).toContain("data-card-state=");
        expect(html).not.toMatch(/class="[^"]*\bundefined\b[^"]*"/);
      }

      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/organisers/off-kilter-theatre-co");
      await expect(page.getByRole("heading", { level: 1, name: "Off-Kilter Theatre Co." })).toBeVisible({ timeout: 60_000 });
      const cards = page.locator("[data-card-state]");
      expect(await cards.count()).toBeGreaterThan(0);
      for (const card of await cards.all()) {
        const state = await card.getAttribute("data-card-state");
        const row = card.locator("[data-card-going], [data-card-going-empty]");
        // Ended: no going row. Otherwise (ticketed elsewhere too) one row of three 24px squares.
        if (state === "ended") {
          await expect(row).toHaveCount(0);
          continue;
        }
        await expect(row).toHaveCount(1);
        const squares = row.locator("[data-card-faces] > *");
        await expect(squares).toHaveCount(3);
        for (const square of await squares.all()) {
          const box = await square.boundingBox();
          expect(box?.width).toBe(24);
          expect(box?.height).toBe(24);
        }
      }
      checkNoApiCalls();
    });

    test("a sample organiser with a cover: the photo, their chips, Share and Report, with no API calls", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/organisers/static-collective");
      await expect(page.getByRole("heading", { level: 1, name: "Static Collective" })).toBeVisible({ timeout: 60_000 });
      await expect(page.locator("[data-organiser-cover] img")).toHaveAttribute("src", "/events/dj-crate-digging.jpg");
      await expect(page.getByRole("list", { name: "Categories" }).getByRole("listitem")).toHaveText([
        "Live music",
        "Late-night",
        "Analogue synths",
      ]);
      await expect(page.getByRole("button", { name: "Share Static Collective" })).toBeVisible();
      await expect(page.getByRole("link", { name: "Report this organiser" })).toHaveAttribute(
        "href",
        /^mailto:support@sheltuh\.com\.au\?subject=Report%3A%20Static%20Collective%20/,
      );
      await noSidewaysScroll(page);
      checkNoApiCalls();
    });

    test("a Who's Going name opens their profile; Message opens a conversation where a sent message appears", async ({
      page,
    }) => {
      const checkNoApiCalls = noApiCalls(page);
      // A sample event that hasn't ended (its list closes once it has, as in live: V4), with a sample
      // member among the six names shown before "Show more". The samples' schedule starts in the current week
      // (lib/sample-schedule.ts), so the page's clock starts an hour before the first one begins and every
      // sample is upcoming whatever the real day.
      await page.clock.install({ time: SAMPLES_UPCOMING_AT });
      const firstMember = (eventId: string) => getSampleGoing(eventId).attendees.slice(0, 6).find((a) => a.profileId);
      const event = sampleEvents.find(
        (e) =>
          e.ticketingMode !== "external" &&
          Date.parse(e.endsAt ?? e.startsAt) > SAMPLES_UPCOMING_AT + 24 * 3600_000 &&
          firstMember(e.id) !== undefined,
      );
      if (!event) throw new Error("no upcoming sample event with a sample member in its first six names");
      const member = firstMember(event.id);
      if (!member?.profileId) throw new Error("no sample member in the first six names");

      await page.goto(`/events/${event.slug}`);
      // The panel opens on a preview; the names are behind "See who's going" (mobile-redesign.md §6.4.2).
      const seeWho = page.getByRole("button", { name: "See who’s going" });
      await expect(seeWho).toHaveAttribute("aria-expanded", "false", { timeout: 60_000 });
      await seeWho.click();
      await expect(seeWho).toHaveAttribute("aria-expanded", "true");
      const names = page.getByRole("list", { name: "People going" });
      await expect(names).toBeVisible({ timeout: 60_000 });
      await names.getByRole("link", { name: member.displayName }).click();

      await expect(page).toHaveURL(new RegExp(`/members/${member.profileId}$`));
      await expect(page.getByRole("heading", { level: 1, name: member.displayName })).toBeVisible();
      await expect(page.getByText("A fictional member, made up for this demo.")).toBeVisible();
      await noSidewaysScroll(page);
      await page.getByRole("link", { name: "Message" }).click();

      await expect(page).toHaveURL(new RegExp(`/messages/${member.profileId}$`));
      await expect(page.getByRole("heading", { level: 1, name: member.displayName })).toBeVisible();
      const box = page.getByRole("textbox", { name: `Message ${member.displayName}` });
      await box.fill("See you at the front!");
      await page.getByRole("button", { name: "Send" }).click();

      const thread = page.getByRole("list", { name: `Messages with ${member.displayName}` });
      await expect(thread.getByRole("listitem").last()).toContainText("See you at the front!");
      await expect(box).toHaveValue("");
      await expect(box).toBeFocused();
      await noSidewaysScroll(page);
      checkNoApiCalls();
    });

    // Refinement (owner, 22 Oct 2026): one clear sample-data disclosure per page (the slim banner at the
    // top), plus the existing non-booking notices where you'd book; no repeated bulky notices.
    test("one sample-data banner per page, and the non-booking notices at the booking points", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/");
      await expect(page.locator("[data-home-section]").first()).toBeVisible({ timeout: 60_000 });
      const banner = page.locator("[data-demo-banner]");
      await expect(banner).toHaveCount(1);
      await expect(banner).toBeVisible();
      await expect(banner).toContainText("No real bookings.");
      // Directly under the header, inside main, and the page's only demo note.
      expect(await banner.evaluate((el) => el.parentElement?.id)).toBe("main");
      await expect(page.locator("main [role='note']")).toHaveCount(1);
      // The banner says it's sample data, so the one event card's counts are bare ("12 going"), in the
      // rails and the phone grids alike (visual QA, PR 1).
      const count = page.locator("[data-event-card]:not([data-variant='weekend']) [data-card-going]").first();
      await expect(count).toHaveText(/^\d+ going$/);

      const now = Date.now();
      const event = sampleEvents.find(
        (e) =>
          (e.ticketingMode ?? "sheltuh") === "sheltuh" &&
          !e.seating &&
          !e.soldOut &&
          e.ticketTypes.some((t) => t.priceCents > 0) &&
          Date.parse(e.startsAt) > now,
      );
      test.skip(!event, "no upcoming paid sample event left to check");
      if (!event) return;
      await page.goto(`/events/${event.slug}`);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
      await expect(page.locator("[data-demo-banner]")).toHaveCount(1);
      await expect(page.getByText(/fictional sample data/)).toHaveCount(0);
      // The booking points still say nothing is booked here.
      const tickets = page.locator("#tickets");
      await expect(tickets).toContainText("Demo only. Nothing is charged or issued.");
      await tickets.locator("[data-quantity-increase]").first().click();
      await expect(tickets).toContainText(/Checkout unavailable in this demo/i);
      await expect(page.getByRole("region", { name: "Who's going" }).getByRole("note")).toContainText("Sample names.");
      await noSidewaysScroll(page);
      checkNoApiCalls();
    });

    test("/swipe is the sample events full screen, with its own demo note, and calls no API", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/swipe");
      const articles = page.getByRole("article");
      await expect(articles.first()).toBeVisible({ timeout: 60_000 });
      expect(await articles.count()).toBeGreaterThan(1);
      // No site header or footer, so no strip at the top: the feed's own corner note says it, once.
      await expect(page.getByRole("banner")).toHaveCount(0);
      await expect(page.getByRole("contentinfo")).toHaveCount(0);
      await expect(page.locator("[data-demo-banner]")).toHaveCount(1);
      await expect(page.locator("[data-demo-banner]")).toContainText("Demo · Sample data");
      await expect(page.getByRole("link", { name: "Close" })).toHaveAttribute("href", "/");
      await noSidewaysScroll(page);
      checkNoApiCalls();
    });

    test("/community is built from the sample events and calls no API", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      // The samples' schedule starts in the current week (lib/sample-schedule.ts): the page's clock starts
      // an hour before the first one begins, so every sample is upcoming whatever the real day.
      await page.clock.install({ time: SAMPLES_UPCOMING_AT });
      await page.goto("/community");
      await expect(page.getByRole("heading", { level: 1 })).toHaveAccessibleName("Find your people.", { timeout: 60_000 });
      await expect(page.getByRole("list", { name: "Local discovery" }).locator("[data-event-card]").first()).toBeVisible();
      await expect(page.locator("[data-city='Melbourne']")).toContainText(/[1-9]\d* upcoming/);
      await noSidewaysScroll(page);
      checkNoApiCalls();
    });

    test("Add to calendar's Apple link is the event's .ics, served inline as text/calendar", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/events/thornbury-dub-session");
      const trigger = page.getByRole("button", { name: "Add to calendar" });
      await expect(trigger).toBeVisible({ timeout: 60_000 });
      await trigger.click();
      const apple = page.getByRole("link", { name: "Apple Calendar" });
      await expect(apple).toHaveAttribute("href", "/events/thornbury-dub-session/calendar.ics");
      expect(await apple.getAttribute("download")).toBeNull();

      const href = await apple.getAttribute("href");
      const res = await page.request.get(href ?? "");
      expect(res.status()).toBe(200);
      expect(res.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
      expect(res.headers()["content-disposition"]).toBe('inline; filename="thornbury-dub-session.ics"');
      expect(res.headers()["cache-control"]).toBe("public, max-age=300, s-maxage=300");
      const ics = await res.text();
      expect(ics.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
      expect(ics).toContain("UID:evt-thornbury-dub-session@sheltuh.com.au\r\n");
      // The sample's start as the demo has it (moved on to the current week: lib/sample-schedule.ts), in UTC to the second.
      const startsAt = sampleEvents.find((e) => e.slug === "thornbury-dub-session")?.startsAt ?? "";
      expect(startsAt).not.toBe("");
      expect(ics).toContain(`DTSTART:${startsAt.replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "")}\r\n`);

      const missing = await page.request.get("/events/never-existed/calendar.ics");
      expect(missing.status()).toBe(404);
      checkNoApiCalls();
    });

    test("/checkout/pay says checkout isn't available in the demo, and never loads Stripe.js", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      const stripeRequests: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).hostname.endsWith("stripe.com")) stripeRequests.push(request.url());
      });
      // Answered here if it were ever asked for, so a request can't hang the test.
      await page.route("https://js.stripe.com/**", (route) => route.fulfill({ contentType: "application/javascript", body: "" }));
      await page.goto(`/checkout/pay?order=ord_${"0".repeat(32)}`);
      await expect(page.getByRole("heading", { level: 1, name: "Checkout isn’t available in this demo" })).toBeVisible({
        timeout: 60_000,
      });
      await expect(page.getByRole("link", { name: "Browse events" })).toHaveAttribute("href", "/");
      // Not even a preconnect to Stripe.js.
      await expect(page.locator('link[href*="stripe.com"]')).toHaveCount(0);
      await noSidewaysScroll(page);
      await page.waitForLoadState("networkidle");
      expect(stripeRequests).toEqual([]);
      checkNoApiCalls();
    });

    test("My tickets lists the sample tickets, upcoming and past; Show ticket opens the sample ticket, with ← My tickets back", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/tickets");
      await expect(page.getByRole("heading", { level: 2, name: /^Upcoming\s*,\s*3$/ })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("heading", { level: 2, name: /^Past\s*,\s*2$/ })).toBeVisible();
      await expect(page.locator("[data-demo-notice]").first()).toBeVisible();
      await expect(page.getByRole("region", { name: /^Upcoming/ }).getByRole("article")).toHaveCount(3);
      await expect(page.getByRole("region", { name: /^Past/ }).getByRole("article")).toHaveCount(2);
      await noSidewaysScroll(page);
      await page.getByRole("region", { name: /^Upcoming/ }).getByRole("link", { name: /^Show ticket/ }).first().click();
      await expect(page).toHaveURL(/\/checkout\/success\?session_id=demo-order-1$/);
      const back = page.locator("[data-my-tickets-back]");
      await expect(back).toBeVisible({ timeout: 60_000 });
      await back.click();
      await expect(page).toHaveURL(/\/tickets$/);
      await expect(page.getByRole("heading", { level: 1, name: "My tickets" })).toBeVisible();
      checkNoApiCalls();
    });

    test("the inbox lists the sample conversations, each opening its thread", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      await page.goto("/messages");
      const conversations = page.getByRole("list", { name: "Conversations" });
      await expect(conversations.getByRole("listitem")).toHaveCount(3, { timeout: 60_000 });
      await conversations.getByRole("link", { name: /Priya R\./ }).click();
      await expect(page).toHaveURL(/\/messages\/priya-r$/);
      await expect(page.getByRole("list", { name: "Messages with Priya R." }).getByRole("listitem")).toHaveCount(3);
      await noSidewaysScroll(page);
      checkNoApiCalls();
    });

    test("sign in and sign up offer no Apple or Google buttons (no accounts in the demo)", async ({ page }) => {
      const checkNoApiCalls = noApiCalls(page);
      for (const path of ["/login", "/signup"]) {
        await page.goto(path);
        await expect(page.getByText("Accounts aren’t configured in this environment yet.")).toBeVisible({ timeout: 60_000 });
        await expect(page.getByRole("button", { name: /(Continue|Sign in) with (Apple|Google)/ })).toHaveCount(0);
        await expect(page.locator('img[src^="/auth/"]')).toHaveCount(0);
        await noSidewaysScroll(page);
      }
      checkNoApiCalls();
    });
  });
}

test("the story card draws a sample event as a JPEG a page can show, outside /api", async ({ page }) => {
  const checkNoApiCalls = noApiCalls(page);
  await page.goto("/events/neon-static");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });

  // Loaded as an image by the page itself (through the service worker, which must let it by).
  const story = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  }, storyCardPath("neon-static", "story"));
  expect(story).toEqual({ width: 1080, height: 1920 });

  const res = await page.request.get(storyCardPath("neon-static", "square"));
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("image/jpeg");
  expect(res.headers()["content-disposition"]).toBe('inline; filename="sheltuh-neon-static-square.jpg"');
  expect(res.headers()["cache-control"]).toMatch(/^public, max-age=0, s-maxage=\d+$/);
  const body = await res.body();
  expect([...body.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  const etag = res.headers()["etag"];
  expect(etag).toMatch(/^"[0-9a-z]+"$/);

  const again = await page.request.get(storyCardPath("neon-static", "square"), { headers: { "if-none-match": etag } });
  expect(again.status()).toBe(304);
  expect((await page.request.get(`${storyCardPath("neon-static", "square")}&x=1`)).status()).toBe(400);
  expect((await page.request.get(storyCardPath("never-existed", "story"))).status()).toBe(404);
  checkNoApiCalls();
});

test("the demo sends nothing to usage analytics (no /ingest, PostHog or Vercel analytics request)", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.startsWith("/ingest") || /posthog/i.test(url.hostname) || url.pathname.startsWith("/_vercel/")) sent.push(request.url());
  });
  await page.goto("/events/dead-letter-office");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 60_000 });
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  expect(sent).toEqual([]);
});

for (const vp of [
  { width: 375, height: 740 },
  { width: 1280, height: 800 },
]) {
  test(`Delete your account (/account/delete) at ${vp.width}px: the explainer, the demo note, no Sign in and no API calls`, async ({
    page,
  }) => {
    await page.setViewportSize(vp);
    const checkNoApiCalls = noApiCalls(page);
    await page.goto("/account/delete");
    await expect(page.getByRole("heading", { level: 1, name: "Delete your Sheltüh account" })).toBeVisible();
    await expect(page.getByText("Accounts aren’t available in this demo.")).toBeVisible();
    // Deleting it yourself is off in this build, as by default (ACCOUNT_DELETION): support does it. e2e/account-delete.spec.ts has it on.
    await expect(page.getByText(/^Email support@sheltuh\.com\.au from the address on your account/)).toBeVisible();
    await expect(page.getByRole("heading", { name: "What’s deleted", exact: true })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toHaveCount(0);
    await expect(page.locator("[data-account-sidebar]")).toHaveCount(0);
    await noSidewaysScroll(page);
    checkNoApiCalls();
  });
}
