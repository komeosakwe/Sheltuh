import { expect, test, type Page, type Request } from "@playwright/test";

/**
 * The organiser's event editor (/dashboard/new) at phone and desktop widths:
 * nothing overflows, and every field fits its column (brand-direction-one.md
 * §6.2). Live mode, signed in with a stored test session (no network: the
 * Supabase URL is a local placeholder), with every /api/* request answered here.
 */

const DAY = 86_400_000;

/** Shows one of the editor's steps, as a person does: the others' cards are hidden (the form stays one form). */
async function showStep(page: Page, name: "Event page" | "Tickets" | "Publish") {
  await page
    .getByRole("navigation", { name: "Event steps" })
    .getByRole("button", { name: new RegExp(`^${name}`) })
    .click();
}

/** Requests to the app's API that no test answered, by method and path (beyond the organiser's own). */
type ExtraRoute = (request: Request, path: string) => { status?: number; json: unknown } | null;

/** `organiser`: fields of GET /api/organisers/me to change (payoutsEnabled, say). */
async function signedInAsOrganiser(page: Page, extra: ExtraRoute = () => null, organiser: Record<string, unknown> = {}) {
  const now = Date.now();
  const session = {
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
  // The storage key supabase-js derives from the placeholder URL (http://127.0.0.1:…/supabase-mock).
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/organisers/me") {
      return route.fulfill({
        json: {
          ownerUserId: "u1",
          organiserId: "org-demo",
          displayName: "Northside Noise",
          contactEmail: "hello@northside.example",
          description: "Warehouse nights.",
          categories: ["live-music"],
          status: "approved",
          createdAt: new Date(now - 200 * DAY).toISOString(),
          updatedAt: new Date(now - 2 * DAY).toISOString(),
          payoutsEnabled: true,
          ...organiser,
        },
      });
    }
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Mia T.", suspended: false } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path.startsWith("/api/favourites")) return route.fulfill({ json: { items: [], ids: [] } });
    const answer = extra(route.request(), path);
    if (answer) return route.fulfill({ status: answer.status ?? 200, json: answer.json });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

/** Opens the editor's Preview sheet (the preview's place in the organiser frame at every width). */
async function openPreview(page: Page) {
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Preview" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closePreview(page: Page) {
  await page.getByRole("dialog", { name: "Preview" }).getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Preview" })).toBeHidden();
}

for (const vp of [
  { width: 320, height: 640 },
  { width: 1440, height: 900 },
]) {
  test.describe(`/dashboard/new at ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });

    test("no sideways scrolling, and every field fits inside the form", async ({ page }) => {
      await signedInAsOrganiser(page);
      await page.goto("/dashboard/new");
      const title = page.getByLabel("Title", { exact: true });
      await expect(title).toBeVisible({ timeout: 30_000 });

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);

      const formBox = await page.locator("form").filter({ has: title }).boundingBox();
      expect(formBox).not.toBeNull();
      const inside = async (names: string[]) => {
        for (const name of names) {
          const box = await page.getByLabel(name, { exact: true }).boundingBox();
          expect(box, name).not.toBeNull();
          expect((box?.x ?? 0) + (box?.width ?? 0), name).toBeLessThanOrEqual((formBox?.x ?? 0) + (formBox?.width ?? 0) + 1);
          expect(box?.x ?? -1, name).toBeGreaterThanOrEqual((formBox?.x ?? 0) - 1);
        }
      };
      await inside(["Starts · date", "Start time", "Ends · date", "End time"]);
      // Every step fits, too.
      await showStep(page, "Tickets");
      await inside(["Days before the event"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await showStep(page, "Publish");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await showStep(page, "Event page");
      // The photo picker is a button-styled label, not the browser's raw file control.
      await expect(page.getByText("Choose a photo")).toBeVisible();
    });
  });
}

/** The draft as the API answers a POST /events: the input back, with its id, as a draft. */
function createdDraft(input: Record<string, unknown>) {
  const now = new Date().toISOString();
  const melbourne = (part: { date: string; time: string }) => new Date(`${part.date}T${part.time}:00+11:00`).toISOString();
  return {
    organiserId: "org-demo",
    eventId: "evt-e2e-seated",
    slug: "neon-static",
    title: input.title,
    description: input.description,
    category: input.category,
    venueName: input.venueName,
    venueAddress: input.venueAddress,
    suburb: input.suburb,
    startsAt: melbourne(input.start as { date: string; time: string }),
    endsAt: melbourne(input.end as { date: string; time: string }),
    organiserName: "Northside Noise",
    ticketTypes: input.ticketTypes,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
    ticketingLocked: false,
    status: "draft",
    moderationLog: [],
    createdAt: now,
    updatedAt: now,
  };
}

test.describe("/dashboard/new with reserved seating", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("choosing Reserved seating saves the draft, then lands on its seat map", async ({ page }) => {
    let draft: ReturnType<typeof createdDraft> | null = null;
    const created: unknown[] = [];
    await signedInAsOrganiser(page, (request, path) => {
      const method = request.method();
      if (method === "POST" && path === "/api/events") {
        const body: Record<string, unknown> = request.postDataJSON();
        created.push(body);
        draft = createdDraft(body);
        return { status: 201, json: draft };
      }
      if (method === "GET" && draft && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
      // No map yet: the editor starts empty.
      if (method === "GET" && draft && path === `/api/events/${draft.eventId}/seat-map`) {
        return { status: 404, json: { error: "This event has no seat map." } };
      }
      return null;
    });
    await page.goto("/dashboard/new");
    await expect(page.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 30_000 });

    await showStep(page, "Tickets");
    const seating = page.getByRole("group", { name: "Seating" });
    await expect(seating.getByRole("radio", { name: "General admission (no assigned seats)" })).toBeChecked();
    const reservedName = "Reserved seating (buyers pick seats on a map)";
    const reserved = seating.getByRole("radio", { name: reservedName });
    // The whole choice is the target (at least 44px tall), not just the radio.
    const option = seating.locator("label").filter({ has: page.getByRole("radio", { name: reservedName }) });
    const box = await option.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await option.click();
    await expect(reserved).toBeChecked();
    await expect(seating.getByText(/Saving takes you to the seat map/)).toBeVisible();
    // Still no sideways scrolling at 320px with the note open.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await showStep(page, "Event page");
    // The page header has its own location search (with a "Suburb" field): fill the editor's.
    const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
    await form.getByLabel("Title", { exact: true }).fill("Neon Static");
    await form.getByLabel("Description", { exact: true }).fill("Four bands, one room.");
    await form.getByLabel("Venue name").fill("The Tote");
    await form.getByLabel("Address", { exact: true }).fill("71 Johnston St");
    await form.getByLabel("Suburb").fill("Collingwood");
    await form.getByLabel("Starts · date").fill("2027-03-06");
    await form.getByLabel("Start time").fill("20:00");
    await form.getByLabel("Ends · date").fill("2027-03-06");
    await form.getByLabel("End time").fill("23:30");
    // Last entry, named with the zone as Starts is. Clear is there before anything is typed (off), so nothing shifts.
    const lastEntry = form.getByLabel("Last entry (Melbourne time, optional)");
    const clear = form.getByRole("button", { name: "Clear last entry" });
    await expect(clear).toHaveAttribute("aria-disabled", "true");
    // Where Clear sits on the page (not the viewport: filling the input may scroll it).
    const pageY = () => clear.evaluate((el) => el.getBoundingClientRect().top + window.scrollY);
    const clearBefore = await pageY();
    // Under 24 hours, a time alone: its date comes from the start.
    await lastEntry.fill("22:30");
    await expect(form.getByLabel("Last entry date")).toHaveCount(0);
    await expect(clear).not.toHaveAttribute("aria-disabled");
    const clearBox = await clear.boundingBox();
    // A 44px target both ways, where it was.
    expect(clearBox?.width ?? 0).toBeGreaterThanOrEqual(44);
    expect(clearBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await pageY()).toBe(clearBefore);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    // Made a festival (to Mon 8 Mar), it asks for the date too, starting from the one the time gave: then Sunday.
    await form.getByLabel("Ends · date").fill("2027-03-08");
    const lastEntryDate = form.getByLabel("Last entry date");
    await expect(lastEntryDate).toHaveValue("2027-03-06");
    await expect(form.getByLabel("Last entry time")).toHaveValue("22:30");
    await lastEntryDate.fill("2027-03-07");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    // Both inputs inside the card at 320px, the date as wide as the start's.
    const dateBox = await lastEntryDate.boundingBox();
    const startDateBox = await form.getByLabel("Starts · date").boundingBox();
    expect(dateBox?.width).toBeCloseTo(startDateBox?.width ?? 0, 0);
    await showStep(page, "Tickets");
    await form.getByLabel("Name", { exact: true }).fill("Stalls");
    await form.getByLabel("Price (A$)").fill("35");
    const note = form.getByLabel("Line on the ticket (optional)");
    await expect(note).not.toHaveAttribute("placeholder");
    await expect(form.locator("[data-ticket-note-count]")).toHaveText("0/600 of 60 characters");
    await note.fill("Be here. Be now. Phones stay in the pouch.");
    await expect(form.getByText("42/60", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: "Save draft and set up seats" }).click();
    await expect(page).toHaveURL(/\/dashboard\/evt-e2e-seated\/seat-map$/, { timeout: 30_000 });
    // The seat-map page has loaded the new draft.
    await expect(page.getByRole("heading", { level: 1, name: "Seat map" })).toBeVisible({ timeout: 30_000 });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ title: "Neon Static", ticketTypes: [{ name: "Stalls", priceCents: 3500 }] });
    expect(created[0]).not.toHaveProperty("seating");
    expect(created[0]).toMatchObject({
      end: { date: "2027-03-08", time: "23:30" },
      lastEntry: { date: "2027-03-07", time: "22:30" },
      ticketNote: "Be here. Be now. Phones stay in the pouch.",
    });
    // The refund policy left as it was: the default.
    expect(created[0]).toMatchObject({ refundPolicy: "no_change_of_mind" });
    expect(created[0]).not.toHaveProperty("refundDays");
  });
});

test.describe("/dashboard/new: an event in Perth (owner plan S8)", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("the suburb gives the state and zone, the legends say Perth time, and the draft is sent with them", async ({ page }) => {
    const created: Record<string, unknown>[] = [];
    await signedInAsOrganiser(page, (request, path) => {
      const method = request.method();
      if (method === "POST" && path === "/api/events") {
        const body: Record<string, unknown> = request.postDataJSON();
        created.push(body);
        return { status: 201, json: { ...createdDraft(body), eventId: "evt-e2e-perth", state: body.state, timeZone: body.timeZone } };
      }
      if (method === "GET" && path === "/api/organisers/me/events/evt-e2e-perth") {
        return { json: { ...createdDraft(created[0] ?? {}), eventId: "evt-e2e-perth", state: "WA", timeZone: "Australia/Perth" } };
      }
      return null;
    });
    await page.goto("/dashboard/new");
    const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
    await expect(form.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(form.getByText("Starts (local time)")).toBeVisible();

    await form.getByLabel("Title", { exact: true }).fill("Northbridge Late Sketch");
    await form.getByLabel("Description", { exact: true }).fill("Life drawing with a jazz trio.");
    await form.getByLabel("Venue name").fill("James Street Studio");
    await form.getByLabel("Address", { exact: true }).fill("40 James Street");
    const suburb = form.getByLabel("Suburb", { exact: true });
    await suburb.fill("Perth");
    // The place and its zone, and (a bare name, no state given) where else there's a Perth.
    const perthHint =
      "Perth, Western Australia · Perth time (AWST) Also in TAS. Add the state (“Perth, TAS”) or pick it from the list.";
    await expect(form.locator("#suburb-hint")).toHaveText(perthHint, { timeout: 30_000 });
    await expect(suburb).toHaveAccessibleDescription(perthHint);
    await expect(form.getByText("Starts (Perth time)")).toBeVisible();
    await expect(form.getByText("Ends (Perth time)")).toBeVisible();
    // Western Australia has two zones (Eucla's too): the choice is there, Perth's chosen.
    await expect(form.getByLabel("Time zone")).toHaveValue("Australia/Perth");
    // 44px targets, and nothing scrolls sideways at 375px.
    expect((await suburb.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect((await form.getByLabel("Time zone").boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await form.getByLabel("Starts · date").fill("2027-03-06");
    await form.getByLabel("Start time").fill("18:30");
    await form.getByLabel("Ends · date").fill("2027-03-06");
    await form.getByLabel("End time").fill("21:30");
    await showStep(page, "Tickets");
    await form.getByLabel("Name", { exact: true }).fill("Drawing place");
    await form.getByLabel("Price (A$)").fill("30");

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect.poll(() => created.length, { timeout: 30_000 }).toBe(1);
    expect(created[0]).toMatchObject({
      suburb: "Perth",
      state: "WA",
      timeZone: "Australia/Perth",
      start: { date: "2027-03-06", time: "18:30" },
      end: { date: "2027-03-06", time: "21:30" },
    });
    await expect(page).toHaveURL(/\/dashboard\/evt-e2e-perth$/, { timeout: 30_000 });
  });

  test("an unknown suburb is refused by the field, with a near spelling, and nothing is sent", async ({ page }) => {
    const created: unknown[] = [];
    await signedInAsOrganiser(page, (request, path) => {
      if (request.method() === "POST" && path === "/api/events") created.push(request.postDataJSON());
      return null;
    });
    await page.goto("/dashboard/new");
    const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
    await expect(form.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 30_000 });
    const suburb = form.getByLabel("Suburb", { exact: true });
    await suburb.fill("Fremantel");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(form.locator("#suburb-error")).toHaveText(
      "We couldn’t find that suburb or town. Did you mean Fremantle, WA?",
      { timeout: 30_000 },
    );
    await expect(suburb).toHaveAttribute("aria-invalid", "true");
    // Its border is the danger colour (globals.css: the invalid rule as specific as the base input rule).
    const danger = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.color = "var(--danger)";
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    });
    expect(await suburb.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(danger);
    expect(created).toEqual([]);

    // The near spelling is a button that fills the field in, and the error goes with the change.
    await form.getByRole("button", { name: "Use Fremantle, WA" }).click();
    await expect(suburb).toHaveValue("Fremantle, WA");
    await expect(suburb).toBeFocused();
    await expect(form.locator("#suburb-error")).toHaveCount(0);
    await expect(suburb).not.toHaveAttribute("aria-invalid", "true");
    await expect(form.locator("#suburb-hint")).toHaveText("Fremantle, Western Australia · Perth time (AWST)");
  });
});

test.describe("/dashboard/[eventId]: refund policy at 320px", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("choosing days saves them; a refused tightening is shown by the policy, with focus there", async ({ page }) => {
    const draft = {
      ...createdDraft({
        title: "Neon Static",
        description: "Four bands, one room.",
        category: "live-music",
        venueName: "The Tote",
        venueAddress: "71 Johnston St",
        suburb: "Collingwood",
        start: { date: "2027-03-06", time: "20:00" },
        end: { date: "2027-03-06", time: "23:30" },
        ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3500, feePolicy: "buyer-pays", quantityAvailable: 100 }],
      }),
      eventId: "evt-e2e-refunds",
      refundPolicy: "days_before",
      refundDays: 7,
    };
    const refusal =
      "This event already has orders, so its refund policy can only become more generous: people who bought tickets keep the refunds they were offered.";
    const saved: Record<string, unknown>[] = [];
    await signedInAsOrganiser(page, (request, path) => {
      const method = request.method();
      if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
      if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
        const body: Record<string, unknown> = request.postDataJSON();
        saved.push(body);
        // The first save loosens (allowed); the second tightens (refused).
        if (saved.length === 1) return { json: { ...draft, refundDays: body.refundDays } };
        return { status: 409, json: { error: refusal, code: "refund_policy_tightened", fieldErrors: { refundPolicy: refusal } } };
      }
      return null;
    });
    await page.goto(`/dashboard/${draft.eventId}`);
    const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
    await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });

    await showStep(page, "Tickets");
    const policy = form.getByRole("group", { name: "Refund policy" });
    const days = policy.getByLabel("Days before the event", { exact: true });
    const none = policy.getByRole("radio", { name: "No refunds for change of mind" });
    await expect(policy.getByRole("radio", { name: "Refunds up to a number of days before the event" })).toBeChecked();
    await expect(days).toHaveValue("7");
    await expect(policy).toContainText("Australian Consumer Law");
    // Each choice is a 44px target.
    for (const option of await policy.locator("label").filter({ has: page.getByRole("radio") }).all()) {
      expect((await option.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }

    await days.fill("3");
    // What buyers will see, dated from the start (Sat 6 Mar 2027, 8:00 pm), as it's typed.
    await expect(policy.locator("#refundDays-preview")).toContainText("(3 days before the event)");
    await form.getByRole("button", { name: "Save draft" }).click();
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ refundPolicy: "days_before", refundDays: 3 });
    // Neither set: both sent as null (none).
    expect(saved[0]).toMatchObject({ lastEntry: null, ticketNote: null });

    await none.check();
    // Never disabled: using it would choose days again.
    await expect(days).toBeEnabled();
    await form.getByRole("button", { name: "Save draft" }).click();
    await expect(policy.getByText(refusal)).toBeVisible();
    // The saved terms, and what they can become.
    await expect(policy).toContainText("It’s currently 3 days: choose 3 or fewer, or keep it.");
    await expect(none).toBeFocused();
    await expect(form.getByRole("alert")).toContainText("See Refund policy.");
    expect(saved[1]).toMatchObject({ refundPolicy: "no_change_of_mind" });
    expect(saved[1]).not.toHaveProperty("refundDays");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe("/dashboard/[eventId]: paid tickets before payouts are set up", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("says so up front, keeps Publish… enabled, and a refused publish moves focus to the reason and its link", async ({
    page,
  }) => {
    const draft = {
      ...createdDraft({
        title: "Neon Static",
        description: "Four bands, one room.",
        category: "live-music",
        venueName: "The Tote",
        venueAddress: "71 Johnston St",
        suburb: "Collingwood",
        start: { date: "2027-03-06", time: "20:00" },
        end: { date: "2027-03-06", time: "23:30" },
        ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3500, feePolicy: "buyer-pays", quantityAvailable: 100 }],
      }),
      eventId: "evt-e2e-paid",
      location: CONFIRMED_PIN,
    };
    const refusal = "Set up payouts before publishing an event with paid tickets. Free events can be published now.";
    const calls: string[] = [];
    await signedInAsOrganiser(
      page,
      (request, path) => {
        const method = request.method();
        if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
        if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
          calls.push("save");
          return { json: draft };
        }
        if (method === "POST" && path === `/api/events/${draft.eventId}/publish`) {
          calls.push("publish");
          return { status: 409, json: { error: refusal, code: "payouts_required" } };
        }
        return null;
      },
      { payoutsEnabled: false },
    );
    await page.goto(`/dashboard/${draft.eventId}`);
    const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
    await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });

    await showStep(page, "Tickets");
    await expect(form.getByText(/^Paid tickets need payouts set up before you can publish\./)).toBeVisible();
    await showStep(page, "Publish");
    const submit = form.getByRole("button", { name: "Publish…" });
    await expect(submit).toBeEnabled();
    await expect(submit).toHaveAccessibleDescription(/Set up payouts to publish\. You can still save a draft\./);
    await expect(form.getByRole("button", { name: "Save draft" })).toBeEnabled();
    for (const link of await form.getByRole("link", { name: "Set up payouts" }).all()) {
      await expect(link).toHaveAttribute("href", "/dashboard/payouts");
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await submit.click();
    await form.getByRole("button", { name: "Publish now" }).click();
    // Named by the reason and focused, which announces it (no role="alert" too).
    const reason = form.getByRole("group", { name: refusal });
    await expect(reason).toBeVisible();
    // Focus is on the refusal (its container), so the link is the next stop.
    await expect(page.locator("[data-payouts-error]")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("[data-payouts-error]").getByRole("link", { name: "Set up payouts" })).toBeFocused();
    await expect(submit).toHaveAccessibleDescription(new RegExp(refusal.slice(0, 30)));
    expect(calls).toEqual(["save", "publish"]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});

/** A saved venue pin in Collingwood: publishing needs one (`location_required` otherwise). */
const CONFIRMED_PIN = { source: "manual_pin", pin: { lat: -37.8, lng: 144.99 } };

/** A free draft for the publish tests (no payouts needed), its venue pinned unless `extra` says otherwise. */
function freeDraft(eventId: string, extra: Record<string, unknown> = {}) {
  return {
    ...createdDraft({
      title: "Neon Static",
      description: "Four bands, one room.",
      category: "live-music",
      venueName: "The Tote",
      venueAddress: "71 Johnston St",
      suburb: "Collingwood",
      start: { date: "2027-03-06", time: "20:00" },
      end: { date: "2027-03-06", time: "23:30" },
      ticketTypes: [{ id: "ga", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 100 }],
    }),
    eventId,
    location: CONFIRMED_PIN,
    ...extra,
  };
}

/** The draft's editor, its save and publish answered by `publish` (with the saved draft). */
async function openDraftToPublish(
  page: Page,
  draft: ReturnType<typeof freeDraft>,
  publish: (draft: ReturnType<typeof freeDraft>) => { status?: number; json: unknown },
) {
  const calls: string[] = [];
  await signedInAsOrganiser(page, (request, path) => {
    const method = request.method();
    if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
    if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
      calls.push("save");
      return { json: draft };
    }
    if (method === "POST" && path === `/api/events/${draft.eventId}/publish`) {
      calls.push("publish");
      return publish(draft);
    }
    return null;
  });
  await page.goto(`/dashboard/${draft.eventId}`);
  const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });
  // Publish… (and Send for review) is on the Publish step.
  await showStep(page, "Publish");
  return { form, calls };
}

for (const vp of [
  { width: 375, height: 800 },
  { width: 1280, height: 900 },
]) {
  test.describe(`/dashboard/[eventId]: publishing at ${vp.width}px`, () => {
    test.use({ viewport: vp });

    test("Publish… asks first (Cancel focused, Escape closes), then it's live, with a link to its page", async ({ page }) => {
      const { form, calls } = await openDraftToPublish(page, freeDraft("evt-e2e-publish"), (draft) => ({
        json: { ...draft, status: "published", ticketingLocked: true },
      }));
      const open = form.getByRole("button", { name: "Publish…" });
      await open.click();
      const question = form.getByRole("group", { name: "Publish this event now?" });
      await expect(question).toContainText("Your followers are emailed about it. Emails can’t be unsent.");
      await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(open).toBeFocused();
      expect(calls).toEqual([]);

      await open.click();
      for (const name of ["Publish now", "Cancel"]) {
        expect((await question.getByRole("button", { name }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await question.getByRole("button", { name: "Publish now" }).click();

      const outcome = page.getByRole("group", { name: "Published" });
      await expect(outcome).toBeFocused();
      await expect(outcome).toContainText("It’s live on Sheltüh now");
      await expect(outcome.getByRole("link", { name: "View your event page" })).toHaveAttribute("href", "/events/neon-static");
      await expect(page.getByRole("heading", { level: 1, name: "Your event" })).toBeVisible();
      await expect(page.getByLabel("Title", { exact: true })).toHaveCount(0);
      expect(calls).toEqual(["save", "publish"]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("sent for review instead: says so, and why when it's known (a seat map)", async ({ page }) => {
      const { form } = await openDraftToPublish(
        page,
        freeDraft("evt-e2e-seated-publish", { seating: { version: 1, seatCount: 40 } }),
        (draft) => ({ json: { ...draft, status: "pending_review" } }),
      );
      await form.getByRole("button", { name: "Publish…" }).click();
      const question = form.getByRole("group", { name: "Send this event for review?" });
      await expect(question).toContainText("Events with a seat map are checked by a person before they go live.");
      await question.getByRole("button", { name: "Send for review" }).click();
      const outcome = page.getByRole("group", { name: "Sent for review" });
      await expect(outcome).toBeFocused();
      await expect(outcome).toContainText("Events with a seat map are checked by a person before they go live.");
      await expect(page.getByRole("heading", { level: 1, name: "Your submission" })).toBeVisible();
    });

    test("refused because it changed meanwhile: says so, focused, with Reload page", async ({ page }) => {
      const { form } = await openDraftToPublish(page, freeDraft("evt-e2e-changed"), () => ({
        status: 409,
        json: { error: "Changed.", code: "event_changed" },
      }));
      await form.getByRole("button", { name: "Publish…" }).click();
      await form.getByRole("button", { name: "Publish now" }).click();
      const refusal = form.getByRole("group", { name: /ticket link changed while it was being published/ });
      await expect(refusal).toBeFocused();
      await expect(refusal.getByRole("button", { name: "Reload page" })).toBeVisible();
      await expect(form.getByRole("button", { name: "Publish…" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}

test.describe("/dashboard/[eventId]: unpublished by Sheltüh, at 375px", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("shows Sheltüh's note, and Send for review sends it with no question", async ({ page }) => {
    const unpublished = freeDraft("evt-e2e-unpublished", {
      ticketingLocked: true,
      rejectionReason: "The photo isn't of this event.",
      moderationLog: [
        { action: "approved", by: "u1", at: "2026-10-20T00:00:00.000Z" },
        { action: "unpublished", by: "sheltuh", at: "2026-10-21T00:00:00.000Z", reason: "The photo isn't of this event." },
      ],
    });
    const { form, calls } = await openDraftToPublish(page, unpublished, (draft) => ({
      json: { ...draft, status: "pending_review", rejectionReason: undefined },
    }));
    await expect(form.getByText("Taken off Sheltüh — note from Sheltüh:")).toBeVisible();
    await expect(form.getByText("The photo isn't of this event.")).toBeVisible();
    await expect(form.getByRole("button", { name: "Publish…" })).toHaveCount(0);
    await form.getByRole("button", { name: "Send for review" }).click();
    const outcome = page.getByRole("group", { name: "Sent for review" });
    await expect(outcome).toBeFocused();
    await expect(outcome).toContainText("Sheltüh took it off the site before");
    expect(calls).toEqual(["save", "publish"]);
  });
});

const TOTE_PLACE_ID = "ChIJtote00000000000000";

/**
 * The venue search (POST /api/places/autocomplete and /details, answered
 * here, never Google): The Tote. Records each body's `input` / `placeId`.
 */
function placesRoutes(log: string[]): (request: Request, path: string) => { status?: number; json: unknown } | null {
  return (request, path) => {
    if (request.method() !== "POST") return null;
    if (path === "/api/places/autocomplete") {
      log.push(`autocomplete:${(request.postDataJSON() as { input: string }).input}`);
      return {
        json: {
          suggestions: [
            { placeId: TOTE_PLACE_ID, primaryText: "The Tote Hotel", secondaryText: "71 Johnston St, Collingwood VIC" },
            { placeId: "ChIJtotebar0000000000", primaryText: "Tote Bar", secondaryText: "Smith St, Fitzroy VIC" },
          ],
        },
      };
    }
    if (path === "/api/places/details") {
      log.push(`details:${(request.postDataJSON() as { placeId: string }).placeId}`);
      return {
        json: {
          placeId: TOTE_PLACE_ID,
          formattedAddress: "71 Johnston St, Collingwood VIC 3066",
          streetAddress: "71 Johnston St",
          locality: "Collingwood",
          state: "VIC",
          postcode: "3066",
          googleMapsUrl: "https://maps.google.com/?cid=1",
        },
      };
    }
    return null;
  };
}

/** A pin: two numbers near Collingwood's centre (the ABS table's; Leaflet may round the last digit). */
function expectPinNearCollingwood(pin: unknown) {
  expect(pin).toEqual({ lat: expect.any(Number), lng: expect.any(Number) });
  const { lat, lng } = pin as { lat: number; lng: number };
  expect(Math.abs(lat + 37.8)).toBeLessThan(0.05);
  expect(Math.abs(lng - 144.99)).toBeLessThan(0.05);
}

for (const vp of [
  { width: 375, height: 800 },
  { width: 1280, height: 900 },
]) {
  test.describe(`/dashboard/[eventId]: the venue location at ${vp.width}px`, () => {
    test.use({ viewport: vp });
    const phone = vp.width < 640;

    test("find the venue on Google Maps, check the pin, save, and publish", async ({ page }) => {
      const draft = freeDraft("evt-e2e-places", { location: undefined });
      const saved: Record<string, unknown>[] = [];
      const places: string[] = [];
      const routes = placesRoutes(places);
      await signedInAsOrganiser(page, (request, path) => {
        const method = request.method();
        if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
        if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
          const body: Record<string, unknown> = request.postDataJSON();
          saved.push(body);
          return { json: { ...draft, location: body.location } };
        }
        if (method === "POST" && path === `/api/events/${draft.eventId}/publish`) {
          return { json: { ...draft, status: "published", ticketingLocked: true } };
        }
        return routes(request, path);
      });
      await page.goto(`/dashboard/${draft.eventId}`);
      const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
      await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });

      // No pin yet: Publish… says so, by the venue (its step is shown), which is focused; nothing is sent.
      await showStep(page, "Publish");
      await form.getByRole("button", { name: "Publish…" }).click();
      const venue = form.getByRole("group", { name: "Venue", exact: true });
      await expect(venue).toBeFocused();
      await expect(venue).toHaveAccessibleDescription("Add the venue location and confirm the pin first.");
      expect(saved).toEqual([]);

      const search = form.getByRole("combobox", { name: "Find the venue on Google Maps" });
      await search.fill("The Tote");
      const list = form.getByRole("listbox", { name: "Places on Google Maps" });
      await expect(list.getByRole("option")).toHaveCount(2);
      await expect(form.getByText("Powered by Google")).toBeVisible();
      expect(places).toEqual(["autocomplete:The Tote"]);
      expect((await list.getByRole("option").first().boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await search.press("ArrowDown");
      await expect(search).toHaveAttribute("aria-activedescendant", /option-0$/);
      await search.press("Enter");

      await expect(form.getByText("Linked to Google Maps:")).toBeVisible();
      // Focus goes from the search (gone) to the place it linked.
      await expect(form.getByRole("group", { name: /^Linked to Google Maps: The Tote Hotel/ })).toBeFocused();
      await expect(form.getByRole("link", { name: /^Check on Google Maps: The Tote Hotel.*\(opens in a new tab\)$/ })).toHaveAttribute(
        "href",
        /query_place_id=ChIJtote00000000000000$/,
      );
      expect(places).toEqual(["autocomplete:The Tote", `details:${TOTE_PLACE_ID}`]);
      // The saved event's own fields stay as they were.
      await expect(form.getByLabel("Venue name")).toHaveValue("The Tote");
      await expect(form.getByRole("heading", { name: "Check the pin" })).toBeVisible();
      await expect(form.getByText("This pin is shown publicly on your event page and map.")).toBeVisible();

      // The suburb's centre, unmoved, isn't the venue: a move (or a zoom to street level) first.
      if (phone) {
        await expect(form.getByText(/^Not checked yet/)).toBeVisible();
        await form.getByRole("button", { name: "Check the pin" }).click();
        const dialog = page.getByRole("dialog", { name: /Check the pin/ });
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Done" }).click();
        await expect(dialog.getByText("Move the map so the pin is on the venue first.")).toBeVisible();
        await dialog.getByRole("button", { name: "Zoom in" }).click();
        await dialog.getByRole("button", { name: "Done" }).click();
      } else {
        await expect(form.getByText(/^Not confirmed yet/)).toBeVisible();
        await expect(form.getByRole("application", { name: "Venue pin" })).toBeVisible();
        await form.getByRole("button", { name: "This is the right spot" }).click();
        await expect(form.getByText("Move the map so the pin is on the venue first.")).toBeVisible();
        await form.getByRole("button", { name: "Zoom in" }).click();
        await form.getByRole("button", { name: "This is the right spot" }).click();
      }
      await expect(form.getByText(/Pin confirmed\./)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      // Change, then Keep: nothing is lost, and focus follows each switch.
      await form.getByRole("button", { name: /^Change the Google Maps place/ }).click();
      await expect(search).toBeFocused();
      await form.getByRole("button", { name: /^Keep The Tote Hotel/ }).click();
      await expect(form.getByRole("group", { name: /^Linked to Google Maps: The Tote Hotel/ })).toBeFocused();
      await expect(form.getByText(/Pin confirmed\./)).toBeVisible();

      await showStep(page, "Publish");
      await form.getByRole("button", { name: "Publish…" }).click();
      await form.getByRole("button", { name: "Publish now" }).click();
      await expect(page.getByRole("group", { name: "Published" })).toBeFocused();
      expect(saved).toHaveLength(1);
      const location = saved[0].location as { source: string; placeId: string; pin: unknown };
      expect(location).toMatchObject({ source: "places", placeId: TOTE_PLACE_ID });
      expectPinNearCollingwood(location.pin);
    });

    test("can't find it on Google Maps: drop a pin, and it's saved alone", async ({ page }) => {
      const draft = freeDraft("evt-e2e-manual-pin", { location: undefined });
      const saved: Record<string, unknown>[] = [];
      await signedInAsOrganiser(page, (request, path) => {
        const method = request.method();
        if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
        if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
          const body: Record<string, unknown> = request.postDataJSON();
          saved.push(body);
          return { json: { ...draft, location: body.location } };
        }
        return null;
      });
      await page.goto(`/dashboard/${draft.eventId}`);
      const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
      await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });

      await form.getByRole("button", { name: "Can’t find it? Enter it yourself" }).click();
      await expect(form.getByText(/^Not on Google Maps: put the pin on the venue below/)).toBeVisible();
      await expect(form.getByRole("heading", { name: "Check the pin" })).toBeFocused();
      await expect(form.getByRole("combobox", { name: "Find the venue on Google Maps" })).toHaveCount(0);
      if (phone) {
        await form.getByRole("button", { name: "Check the pin" }).click();
        const dialog = page.getByRole("dialog", { name: /Check the pin/ });
        // The keyboard alternative to dragging: an arrow key moves the map.
        await dialog.getByRole("application", { name: "Venue pin" }).focus();
        await page.keyboard.press("ArrowRight");
        await dialog.getByRole("button", { name: "Done" }).click();
      } else {
        await form.getByRole("application", { name: "Venue pin" }).focus();
        await page.keyboard.press("ArrowRight");
        await form.getByRole("button", { name: "This is the right spot" }).click();
      }
      await expect(form.getByText(/Pin confirmed\./)).toBeVisible();
      await form.getByRole("button", { name: "Save draft" }).click();
      await expect.poll(() => saved.length, { timeout: 30_000 }).toBe(1);
      const location = saved[0].location as { source: string; pin: unknown };
      expect(location.source).toBe("manual_pin");
      expectPinNearCollingwood(location.pin);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}

for (const vp of [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
]) {
  test.describe(`/dashboard/new: the steps, the save bar and the preview at ${vp.width}px`, () => {
    test.use({ viewport: vp });
    const desktop = vp.width >= 1280;

    test("three steps in one form, a sticky save bar that never covers a focused field, and no sideways scroll", async ({ page }) => {
      await signedInAsOrganiser(page);
      await page.goto("/dashboard/new");
      const title = page.getByLabel("Title", { exact: true });
      await expect(title).toBeVisible({ timeout: 30_000 });
      const nav = page.getByRole("navigation", { name: "Event steps" });
      await expect(nav.getByRole("button", { name: /^Event page/ })).toHaveAttribute("aria-current", "step");

      // Phones: the three steps sit in a row (the labels fit on one line each); desktop: a rail, one under another.
      const boxes = await nav.getByRole("button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
      expect(boxes).toHaveLength(3);
      if (desktop) {
        expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
        expect(Math.round(boxes[0].width)).toBeGreaterThanOrEqual(176);
      } else {
        expect(boxes[1].x).toBeGreaterThan(boxes[0].x);
        for (const box of boxes) expect(box.height).toBeLessThan(110);
      }

      // The bar is on every step, in view, with 44px buttons.
      const bar = page.locator("[data-edit-bar]");
      for (const step of ["Event page", "Tickets", "Publish"] as const) {
        await showStep(page, step);
        await expect(bar).toBeInViewport({ ratio: 1 });
        const save = bar.getByRole("button", { name: "Save draft" });
        expect((await save.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      }

      // Tabbing through a step: a focused field is never under the bar (globals.css pads the scroll by --editbar-h).
      await showStep(page, "Event page");
      // No smooth scrolling (it's only on without reduced motion), so each Tab has scrolled when it returns.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.getByLabel("Address", { exact: true }).focus();
      for (let i = 0; i < 14; i++) {
        await page.keyboard.press("Tab");
        const { bottom, inBar } = await page.evaluate(() => {
          const el = document.activeElement;
          return { bottom: el?.getBoundingClientRect().bottom ?? 0, inBar: Boolean(el?.closest("[data-edit-bar]")) };
        });
        if (inBar) break;
        const barTop = (await bar.boundingBox())?.y ?? 0;
        expect(bottom).toBeLessThanOrEqual(barTop + 1);
      }
    });

    test("a failed save on another step: the step switches, the summary links to each field, and the count shows on the nav", async ({
      page,
    }) => {
      await signedInAsOrganiser(page);
      await page.goto("/dashboard/new");
      await expect(page.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 30_000 });
      await showStep(page, "Tickets");
      await page.getByLabel("Price (A$)").fill("0.5");
      await page.getByRole("button", { name: "Save draft" }).click();

      // The first bad field is on the Event page step: it's shown and focused.
      await expect(page.getByLabel("Title", { exact: true })).toBeFocused();
      const summary = page.locator("[data-error-summary]");
      await expect(summary).toContainText("fields need fixing");
      await expect(summary).toContainText("Ticket 1 price: A paid ticket must cost at least A$1");
      const nav = page.getByRole("navigation", { name: "Event steps" });
      await expect(nav.locator("[data-step-errors]")).toHaveCount(2);

      await summary.getByRole("button", { name: /^Ticket 1 price/ }).click();
      await expect(page.getByLabel("Price (A$)")).toBeFocused();
      await expect(nav.getByRole("button", { name: /^Tickets/ })).toHaveAttribute("aria-current", "step");
      await expect(summary).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("the live preview is the real event page at phone width, follows the draft, and is not clickable", async ({ page }) => {
      await signedInAsOrganiser(page);
      await page.goto("/dashboard/new");
      await expect(page.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 30_000 });
      const frame = page.frameLocator("iframe[title='Event page preview']");

      // In the organiser dashboard's frame the preview is in a sheet at every width (its column is too
      // narrow for a third one: editor/PreviewPanel.tsx); the admin editor keeps the panel from 1280px.
      await expect(page.getByRole("complementary", { name: "Event page preview" })).toHaveCount(0);
      const dialog = await openPreview(page);
      expect((await dialog.locator("iframe").boundingBox())?.width ?? 0).toBeLessThanOrEqual(384);

      // Empty: the page's own placeholders.
      await expect(frame.getByRole("heading", { level: 1, name: "Untitled event" })).toBeVisible({ timeout: 30_000 });
      await expect(frame.getByText("Venue to be added")).toBeVisible();
      // The phone layout (the frame's own width decides it): the buy bar's place is below lg, the desktop's two columns are not.
      expect(await frame.locator("html").evaluate((el) => el.ownerDocument.defaultView?.innerWidth ?? 0)).toBeLessThanOrEqual(384);
      // The editor's theme classes came with it: the page's own font.
      expect(await frame.locator("h1").evaluate((el) => getComputedStyle(el).fontFamily)).toContain("Instrument");

      await closePreview(page);
      await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeFocused();

      // Opened again, it follows the draft.
      await page.getByLabel("Title", { exact: true }).fill("Neon Static");
      await openPreview(page);
      await expect(frame.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible({ timeout: 10_000 });
      // Nothing in it is a control: inert (no tab stop, no click).
      await expect(frame.locator("[data-event-preview]")).toHaveJSProperty("inert", true);
      await closePreview(page);
    });

    test("a ticket's description is sent with it, and is shown in the preview", async ({ page }) => {
      const saved: Record<string, unknown>[] = [];
      const draft = freeDraft("evt-e2e-ticket-desc");
      await signedInAsOrganiser(page, (request, path) => {
        const method = request.method();
        if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
        if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
          const body: Record<string, unknown> = request.postDataJSON();
          saved.push(body);
          return { json: draft };
        }
        return null;
      });
      await page.goto(`/dashboard/${draft.eventId}`);
      await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });
      await showStep(page, "Tickets");
      await page.getByLabel("Description (optional)").fill("Standing room, all four bands.");
      await openPreview(page);
      await expect(
        page.frameLocator("iframe[title='Event page preview']").getByText("Standing room, all four bands."),
      ).toBeVisible({ timeout: 15_000 });
      await closePreview(page);
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect.poll(() => saved.length, { timeout: 30_000 }).toBe(1);
      expect((saved[0].ticketTypes as { description?: string }[])[0].description).toBe("Standing room, all four bands.");
    });

    test("bold from the toolbar and italic from the keyboard: sent as markers, shown formatted in the preview", async ({ page }) => {
      const saved: Record<string, unknown>[] = [];
      const draft = freeDraft("evt-e2e-formatting");
      await signedInAsOrganiser(page, (request, path) => {
        const method = request.method();
        if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
        if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
          saved.push(request.postDataJSON());
          return { json: draft };
        }
        return null;
      });
      // A non-Apple platform wherever the suite runs (macOS too): the hint says Ctrl, and Ctrl+I formats
      // (useApplePlatform reads navigator.platform, and only falls back to the user agent when it's empty).
      await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "Linux x86_64" }));
      await page.goto(`/dashboard/${draft.eventId}`);
      const description = page.getByLabel("Description", { exact: true });
      await expect(description).toHaveValue("Four bands, one room.", { timeout: 30_000 });
      await expect(description).toHaveAccessibleDescription(
        "Shown in About this event. Select words, then choose Bold, Italic or Underline (Ctrl+B, I, U). Stars and underscores in the text set the style.",
      );

      const toolbar = page.getByRole("group", { name: "Format text" });
      for (const name of ["Bold", "Italic", "Underline"]) {
        const box = await toolbar.getByRole("button", { name }).boundingBox();
        expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44);
        expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(44);
      }

      // Select "bands" (as a double-click or drag would), then press Bold: the field keeps focus and the word stays selected.
      await description.evaluate((el: HTMLTextAreaElement) => {
        el.focus();
        el.setSelectionRange(5, 10);
      });
      await toolbar.getByRole("button", { name: "Bold" }).click();
      await expect(description).toHaveValue("Four **bands**, one room.");
      await expect(description).toBeFocused();
      expect(await description.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("bands");

      // Ctrl+I on "room", and the browser's own undo (Ctrl+Z, ⌘Z on macOS) takes it back: it was inserted like typing.
      await description.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.indexOf("room"), el.value.indexOf("room") + 4));
      await page.keyboard.press("Control+i");
      await expect(description).toHaveValue("Four **bands**, one *room*.");
      await page.keyboard.press("ControlOrMeta+z");
      await expect(description).toHaveValue("Four **bands**, one room.");
      await page.keyboard.press("Control+i");
      await expect(description).toHaveValue("Four **bands**, one *room*.");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      const frame = page.frameLocator("iframe[title='Event page preview']");
      await openPreview(page);
      const about = frame.getByRole("region", { name: "About this event" });
      await expect(about.locator("strong")).toHaveText("bands", { timeout: 15_000 });
      await expect(about.locator("em")).toHaveText("room");
      await expect(about).toContainText("Four bands, one room.");
      await closePreview(page);

      await page.getByRole("button", { name: "Save draft" }).click();
      await expect.poll(() => saved.length, { timeout: 30_000 }).toBe(1);
      expect(saved[0].description).toBe("Four **bands**, one *room*.");
    });

    test("the Before you go rows: three to start, stacked on phones, refused by their input, shown in the preview, sent as on screen", async ({ page }) => {
      const saved: Record<string, unknown>[] = [];
      const draft = freeDraft("evt-e2e-before-you-go");
      await signedInAsOrganiser(page, (request, path) => {
        const method = request.method();
        if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
        if (method === "PATCH" && path === `/api/events/${draft.eventId}`) {
          const body: Record<string, unknown> = request.postDataJSON();
          saved.push(body);
          return { json: { ...draft, beforeYouGo: body.beforeYouGo ?? undefined } };
        }
        return null;
      });
      await page.goto(`/dashboard/${draft.eventId}`);
      await expect(page.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });
      const fields = page.getByRole("group", { name: "Before you go (optional)" });
      await expect(fields).toHaveAccessibleDescription(
        "What people should know before they arrive. Up to 5 short rows. No links.",
      );
      const row = (n: number) => fields.getByRole("group", { name: `Row ${n}` });
      const label = (n: number) => row(n).getByLabel("Label");
      const value = (n: number) => row(n).getByLabel("Value");
      await expect(fields.locator("[data-before-you-go-row]")).toHaveCount(3);
      await expect(label(1)).toHaveAttribute("placeholder", "Entry");
      await expect(value(1)).toHaveAttribute("placeholder", "7:30 pm – 10:30 pm");

      // Phones: the label above the value. Desktop: side by side. Both at least 44px tall.
      const labelBox = await label(1).boundingBox();
      const valueBox = await value(1).boundingBox();
      if (!labelBox || !valueBox) throw new Error("row 1 not laid out");
      if (desktop) expect(Math.abs(labelBox.y - valueBox.y)).toBeLessThan(1);
      else expect(valueBox.y).toBeGreaterThan(labelBox.y + labelBox.height);
      for (const box of [labelBox, valueBox]) expect(box.height).toBeGreaterThanOrEqual(44);

      // Up to 5 rows: Add a row goes away.
      await fields.getByRole("button", { name: "Add a row" }).click();
      await expect(label(4)).toBeFocused();
      await fields.getByRole("button", { name: "Add a row" }).click();
      await expect(fields.getByRole("button", { name: "Add a row" })).toHaveCount(0);
      await fields.getByRole("button", { name: "Remove row 5" }).click();
      await fields.getByRole("button", { name: "Remove row 4" }).click();

      // A link: refused by its input, nothing sent.
      await label(1).fill("Entry");
      await value(1).fill("7:30 pm – 10:30 pm");
      await label(2).fill("Tickets");
      await value(2).fill("sheltuh.com.au/neon");
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect(value(2)).toBeFocused();
      await expect(value(2)).toHaveAttribute("aria-invalid", "true");
      await expect(value(2)).toHaveAccessibleDescription("Row 2's value can't include links or web addresses.");
      expect(saved).toHaveLength(0);

      await label(2).fill("Age");
      await value(2).fill("18+ event — bring photo ID.");
      await expect(value(2)).not.toHaveAttribute("aria-invalid");
      await openPreview(page);
      const section = page.frameLocator("iframe[title='Event page preview']").getByRole("region", { name: "The essentials." });
      await expect(section).toContainText("18+ event — bring photo ID.", { timeout: 15_000 });
      await expect(section.locator("dt")).toHaveText(["01 / Entry", "02 / Age"], { ignoreCase: true });
      await closePreview(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      // Row 3 left empty: sent in its place (the API drops it), so the API's "Row N" is the row on screen.
      await page.getByRole("button", { name: "Save draft" }).click();
      await expect.poll(() => saved.length, { timeout: 30_000 }).toBe(1);
      expect(saved[0].beforeYouGo).toEqual([
        { label: "Entry", value: "7:30 pm – 10:30 pm" },
        { label: "Age", value: "18+ event — bring photo ID." },
        { label: "", value: "" },
      ]);
    });
  });
}

// docs/architecture.md, "Photo focus": the Photo card's Focus control, saved apart from the photo's bytes.
test.describe("/dashboard/[eventId]: photo focus at 375px", () => {
  test.use({ viewport: { width: 375, height: 800 } });

  test("moving the focus with the keyboard updates the crop previews and saves only the focus", async ({ page }) => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const draft = freeDraft("evt-e2e-focus", { imageUrl: "/api/events/evt-e2e-focus/image?v=1", imageFocus: { x: 30, y: 40 } });
    const saved: unknown[] = [];
    await signedInAsOrganiser(page, (request, path) => {
      const method = request.method();
      if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
      if (method === "PATCH" && path === `/api/events/${draft.eventId}`) return { json: draft };
      if (method === "PATCH" && path === `/api/events/${draft.eventId}/image`) {
        saved.push(request.postDataJSON());
        return { json: { ...draft, imageFocus: { x: 35, y: 40 } } };
      }
      return null;
    });
    // Registered after the catch-all, so it answers first: the saved photo's bytes.
    await page.route("**/api/events/evt-e2e-focus/image*", (route) =>
      route.request().method() === "GET" ? route.fulfill({ contentType: "image/png", body: png }) : route.fallback(),
    );
    await page.goto(`/dashboard/${draft.eventId}`);
    const focus = page.getByRole("slider", { name: "Focus" });
    await expect(focus).toBeVisible({ timeout: 30_000 });
    await expect(focus).toHaveAttribute("aria-valuetext", "30% across, 40% down");

    await focus.focus();
    await page.keyboard.press("ArrowRight");
    await expect(focus).toHaveAttribute("aria-valuetext", "35% across, 40% down");
    const crops = page.locator("[data-focus-control] img[style*='object-position']");
    await expect(crops).toHaveCount(2);
    for (const crop of await crops.all()) await expect(crop).toHaveCSS("object-position", "35% 40%");

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect.poll(() => saved).toEqual([{ focus: { x: 35, y: 40 } }]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });

  // Round 2 Part 2: "Show the whole photo in the home banner" (event_images.banner_fit), saved with the focus in one PATCH.
  test("the banner toggle shows the whole photo in its 5:2 and 4:5 previews, under the scrim, and saves only the fit", async ({ page }) => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const draft = freeDraft("evt-e2e-fit", { imageUrl: "/api/events/evt-e2e-fit/image?v=1" });
    const saved: unknown[] = [];
    await signedInAsOrganiser(page, (request, path) => {
      const method = request.method();
      if (method === "GET" && path === `/api/organisers/me/events/${draft.eventId}`) return { json: draft };
      if (method === "PATCH" && path === `/api/events/${draft.eventId}`) return { json: draft };
      if (method === "PATCH" && path === `/api/events/${draft.eventId}/image`) {
        saved.push(request.postDataJSON());
        return { json: { ...draft, bannerFit: "whole" } };
      }
      return null;
    });
    await page.route("**/api/events/evt-e2e-fit/image*", (route) =>
      route.request().method() === "GET" ? route.fulfill({ contentType: "image/png", body: png }) : route.fallback(),
    );
    await page.goto(`/dashboard/${draft.eventId}`);
    const toggle = page.getByRole("checkbox", { name: "Show the whole photo in the home banner" });
    await expect(toggle).toBeVisible({ timeout: 30_000 });
    await expect(toggle).not.toBeChecked();
    // A 44px target: the whole label.
    const label = await page.locator("label").filter({ has: toggle }).boundingBox();
    expect(label?.height ?? 0).toBeGreaterThanOrEqual(44);

    const preview = page.locator("[data-banner-preview] img");
    await expect(preview).toHaveCSS("object-fit", "cover");
    const box = await page.locator("[data-banner-preview] > div").first().boundingBox();
    expect((box?.width ?? 0) / (box?.height ?? 1)).toBeCloseTo(2.5, 1);
    const phone = page.locator("[data-banner-phone-preview] img");
    const phoneBox = await page.locator("[data-banner-phone-preview] > div").first().boundingBox();
    expect((phoneBox?.width ?? 0) / (phoneBox?.height ?? 1)).toBeCloseTo(0.8, 1);
    // The home's scrim where the words sit, on both previews.
    for (const frame of ["[data-banner-preview]", "[data-banner-phone-preview]"]) {
      await expect(page.locator(`${frame} [data-preview-scrim]`)).toHaveCSS("background-image", /linear-gradient/);
    }
    await toggle.check();
    await expect(preview).toHaveCSS("object-fit", "contain");
    await expect(phone).toHaveCSS("object-fit", "contain");
    await expect(phone).toHaveCSS("object-position", "50% 0%");

    await page.getByRole("button", { name: "Save draft" }).click();
    await expect.poll(() => saved).toEqual([{ bannerFit: "whole" }]);
    await expect(toggle).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});

// docs/architecture.md, "Sequential ticket releases": the tick box is on tickets after the first only.
for (const vp of [
  { width: 375, height: 740 },
  { width: 1440, height: 900 },
]) {
  test.describe(`/dashboard/new release order at ${vp.width}×${vp.height}`, () => {
    test.use({ viewport: vp });

    test("the second ticket has an easy-to-tap 'Opens when the ticket above sells out' box, the first has none", async ({ page }) => {
      await signedInAsOrganiser(page);
      await page.goto("/dashboard/new");
      await expect(page.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 30_000 });
      await showStep(page, "Tickets");
      const label = "Opens when the ticket above sells out";
      await expect(page.getByLabel(label)).toHaveCount(0);
      await page.getByRole("button", { name: "Add ticket type" }).click();
      const box = page.getByLabel(label);
      await expect(box).toBeVisible();
      await expect(page.getByLabel(label)).toHaveCount(1);
      const target = await page.locator("label").filter({ hasText: label }).boundingBox();
      expect(target?.height ?? 0).toBeGreaterThanOrEqual(44);
      // A ticket added after another starts locked.
      await expect(box).toBeChecked();
      await box.uncheck();
      await expect(box).not.toBeChecked();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}

/**
 * Inside the organiser dashboard's frame (its 264px sidebar beside the page) the editor's rail goes
 * beside the form only from 1280px (`col-lg`, globals.css), and the preview stays in its sheet, so
 * the form is never squeezed: one column at 1024 and 1100, the rail beside it from 1280.
 */
for (const vp of [
  { width: 1024, height: 900 },
  { width: 1100, height: 900 },
  { width: 1440, height: 900 },
]) {
  test(`/dashboard/new in the organiser frame at ${vp.width}px: the form is at least 560px wide`, async ({ page }) => {
    await page.setViewportSize(vp);
    await signedInAsOrganiser(page);
    await page.goto("/dashboard/new");
    await expect(page.getByLabel("Title", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-organiser-sidebar]")).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Event page preview" })).toHaveCount(0);
    expect((await page.locator("[data-step-panel='1']").boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(560);
    const steps = await page
      .getByRole("navigation", { name: "Event steps" })
      .getByRole("button")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    // A row of three below 1280 in the frame; a rail (one under another) from it.
    if (vp.width >= 1280) expect(steps[1].y).toBeGreaterThan(steps[0].y);
    else expect(steps[1].x).toBeGreaterThan(steps[0].x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
