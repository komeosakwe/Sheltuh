import { expect, test, type Page, type Request } from "@playwright/test";

/**
 * The organiser's event editor at phone and desktop widths: the New event steps (/dashboard/new,
 * FINAL frames 807:11955, 807:12112, 807:12226, 807:12351) and a saved event's Manage page
 * (/dashboard/[eventId], 807:11475, 807:11533, 807:12470), whose rows and settings open editor panels.
 * Nothing overflows, and every field fits its column. Live mode, signed in with a stored test session
 * (no network: the Supabase URL is a local placeholder), with every /api/* request answered here.
 */

/** The New event steps' name field (the Manage page's title is labelled "Title"). */
const EVENT_NAME = "Event name";

const DAY = 86_400_000;
/** A 1×1 PNG: a profile picture chosen in the editor, and what the logo route serves. */
const TINY_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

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
          // A profile picture: publishing needs one (a test without one says `logoUrl: undefined`).
          logoUrl: "/api/organisers/org-demo/logo?v=1",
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

/**
 * Opens the Preview sheet (the real event page in a phone-sized frame): on the New event steps its button
 * sits under the header below 1280px, and from there the Preview column's phone card opens it; on the
 * Manage page it's More ⋯ → Preview event page.
 */
async function openPreview(page: Page) {
  const steps = page.getByRole("button", { name: "Preview event page", exact: true }).filter({ visible: true });
  if ((await steps.count()) > 0) await steps.first().click();
  else {
    await page.getByRole("button", { name: "More ⋯" }).click();
    await page.getByRole("menu", { name: "More actions" }).getByRole("menuitem", { name: "Preview event page" }).click();
  }
  const dialog = page.getByRole("dialog", { name: "Preview" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closePreview(page: Page) {
  await page.getByRole("dialog", { name: "Preview" }).getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Preview" })).toBeHidden();
}

/**
 * The Manage page: opens the editor panel a row or setting controls (a modal dialog named by its title,
 * whose fields stay part of the page's one form).
 */
async function openPanel(page: Page, opener: string | RegExp, title: string) {
  await page.getByRole("button", { name: opener }).first().click();
  const panel = page.getByRole("dialog", { name: title, exact: true });
  await expect(panel).toBeVisible();
  return panel;
}

/** Closes a Manage panel with its Done (what was typed stays, to be saved). */
async function closePanel(page: Page, title: string) {
  const panel = page.getByRole("dialog", { name: title, exact: true });
  await panel.getByRole("button", { name: "Done" }).click();
  await expect(panel).toBeHidden();
}

/** The Manage page's save: More ⋯ → Save changes (the frames' only primary is Submit for review). */
async function saveChanges(page: Page) {
  await page.getByRole("button", { name: "More ⋯" }).click();
  await page.getByRole("menu", { name: "More actions" }).getByRole("menuitem", { name: "Save changes" }).click();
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
      const title = page.getByLabel(EVENT_NAME, { exact: true });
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
      // Refunds is a select (frame 807:12112): its days field shows once days are chosen.
      const refunds = page.getByRole("combobox", { name: "Refunds" });
      await refunds.selectOption("days_before");
      await inside(["Days before the event"]);
      const refundsBox = await refunds.boundingBox();
      expect((refundsBox?.x ?? 0) + (refundsBox?.width ?? 0)).toBeLessThanOrEqual((formBox?.x ?? 0) + (formBox?.width ?? 0) + 1);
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
  // A touch phone: the form's controls are 44px targets there (39 tall with a mouse, as the frames draw them).
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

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
    await expect(page.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });

    await showStep(page, "Tickets");
    const seating = page.getByRole("group", { name: "Seating" });
    // A select, as frame 807:12112 draws it (it was two radios): general admission to start.
    const choice = seating.getByRole("combobox", { name: "Seating" });
    await expect(choice).toHaveValue("general");
    await expect(choice.locator("option:checked")).toHaveText("General admission");
    // A 44px target.
    expect((await choice.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await choice.selectOption({ label: "Reserved seating (buyers pick seats on a map)" });
    await expect(choice).toHaveValue("reserved");
    await expect(seating.getByText(/Saving takes you to the seat map/)).toBeVisible();
    // Still no sideways scrolling at 320px with the note open.
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await showStep(page, "Event page");
    // The page header has its own location search (with a "Suburb" field): fill the editor's.
    const form = page.locator("form").filter({ has: page.getByLabel(EVENT_NAME, { exact: true }) });
    await form.getByLabel(EVENT_NAME, { exact: true }).fill("Neon Static");
    await form.getByLabel("Short description", { exact: true }).fill("Four bands, one room.");
    await form.getByLabel("Venue name").fill("The Tote");
    await form.getByLabel("Address", { exact: true }).fill("71 Johnston St");
    await form.getByLabel("Suburb").fill("Collingwood");
    await form.getByLabel("Starts · date").fill("2027-03-06");
    await form.getByLabel("Start time").fill("20:00");
    await form.getByLabel("Ends · date").fill("2027-03-06");
    await form.getByLabel("End time").fill("23:30");
    // Last entry isn't drawn in the frames: it waits behind its own button, and opens focused.
    await expect(form.getByLabel("Last entry (Melbourne time, optional)")).toHaveCount(0);
    await form.getByRole("button", { name: "+ Last entry (optional)" }).click();
    // Named with the zone as Starts is. Clear is there before anything is typed (off), so nothing shifts.
    const lastEntry = form.getByLabel("Last entry (Melbourne time, optional)");
    await expect(lastEntry).toBeFocused();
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
    // The ticket's line waits behind its own button too (at the foot of Seating and refunds).
    await form.getByRole("button", { name: "+ Line on the ticket (optional)" }).click();
    const note = form.getByLabel("Line on the ticket (optional)");
    await expect(note).toBeFocused();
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
  // A touch phone: the form's controls are 44px targets there (39 tall with a mouse, as the frames draw them).
  test.use({ viewport: { width: 375, height: 800 }, hasTouch: true });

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
    const form = page.locator("form").filter({ has: page.getByLabel(EVENT_NAME, { exact: true }) });
    await expect(form.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(form.getByText("Starts (local time)")).toBeVisible();

    await form.getByLabel(EVENT_NAME, { exact: true }).fill("Northbridge Late Sketch");
    await form.getByLabel("Short description", { exact: true }).fill("Life drawing with a jazz trio.");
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

    // Save draft is step 1's (frame 807:11955); the Tickets step's bar is Back and Next: Publish.
    await showStep(page, "Event page");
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
    const form = page.locator("form").filter({ has: page.getByLabel(EVENT_NAME, { exact: true }) });
    await expect(form.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });
    const suburb = form.getByLabel("Suburb", { exact: true });
    await suburb.fill("Fremantel");
    await page.getByRole("button", { name: "Save draft" }).click();
    await expect(form.locator("#suburb-error")).toHaveText(
      "We couldn’t find that suburb or town. Did you mean Fremantle, WA?",
      { timeout: 30_000 },
    );
    await expect(suburb).toHaveAttribute("aria-invalid", "true");
    // Its border is the signal colour, as the frames draw an invalid field (807:12529 "Address": a 2px signal
    // stroke; editor/form-styles.ts), no longer the danger red.
    const danger = await page.evaluate(() => {
      const probe = document.createElement("div");
      probe.style.color = "var(--signal)";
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
  // A touch phone: the form's controls are 44px targets there (39 tall with a mouse, as the frames draw them).
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });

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

    // The Refunds setting (a chevron button with its value) opens its panel; the policy is a select there.
    await expect(page.getByRole("button", { name: "Refunds Up to 7 days" })).toBeVisible();
    const panel = await openPanel(page, /^Refunds /, "Refunds");
    const policy = panel.getByRole("group", { name: "Refunds" });
    const choice = policy.getByRole("combobox", { name: "Refunds" });
    const days = policy.getByLabel("Days before the event", { exact: true });
    await expect(choice).toHaveValue("days_before");
    await expect(choice.locator("option:checked")).toHaveText("Up to a number of days before the event");
    await expect(days).toHaveValue("7");
    await expect(policy).toContainText("Australian Consumer Law");
    // The select and the days are 44px targets.
    for (const control of [choice, days]) expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

    await days.fill("3");
    // What buyers will see, dated from the start (Sat 6 Mar 2027, 8:00 pm), as it's typed.
    await expect(policy.locator("#refundDays-preview")).toContainText("(3 days before the event)");
    await closePanel(page, "Refunds");
    await saveChanges(page);
    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0]).toMatchObject({ refundPolicy: "days_before", refundDays: 3 });
    // Neither set: both sent as null (none).
    expect(saved[0]).toMatchObject({ lastEntry: null, ticketNote: null });

    await openPanel(page, /^Refunds /, "Refunds");
    await choice.selectOption("no_change_of_mind");
    // The days field goes with the days (the select's other choice brings it back).
    await expect(days).toHaveCount(0);
    await closePanel(page, "Refunds");
    await saveChanges(page);
    // Refused: its panel opens again, the reason by the policy, focus on the select.
    await expect(policy.getByText(refusal)).toBeVisible();
    // The saved terms, and what they can become.
    await expect(policy).toContainText("It’s currently 3 days: choose 3 or fewer, or keep it.");
    await expect(choice).toBeFocused();
    await expect(form.getByRole("alert")).toContainText("See Refunds.");
    expect(saved[1]).toMatchObject({ refundPolicy: "no_change_of_mind" });
    expect(saved[1]).not.toHaveProperty("refundDays");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
});

test.describe("/dashboard/[eventId]: paid tickets before payouts are set up", () => {
  test.use({ viewport: { width: 320, height: 640 } });

  test("says so up front, keeps Submit for review enabled, and a refused publish moves focus to the reason and its link", async ({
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

    // The Tickets panel says so by the tickets.
    await openPanel(page, /^Tickets: /, "Tickets");
    await expect(form.getByText(/^Paid tickets need payouts set up before you can publish\./)).toBeVisible();
    await closePanel(page, "Tickets");
    // The top bar's Submit for review (Publish… before the Manage page) stays usable, and says why first.
    const submit = page.getByRole("button", { name: "Submit for review" });
    await expect(submit).toBeEnabled();
    await expect(submit).toHaveAccessibleDescription(/Set up payouts to publish\. You can still save a draft\./);
    // Saving stays open: More ⋯ → Save changes.
    await page.getByRole("button", { name: "More ⋯" }).click();
    await expect(page.getByRole("menuitem", { name: "Save changes" })).not.toHaveAttribute("aria-disabled");
    await page.keyboard.press("Escape");
    for (const link of await form.getByRole("link", { name: "Set up payouts" }).all()) {
      if (!(await link.isVisible())) continue;
      await expect(link).toHaveAttribute("href", "/dashboard/payouts");
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

    await submit.click();
    const panel = page.getByRole("dialog", { name: "Publish", exact: true });
    await panel.getByRole("button", { name: "Publish now" }).click();
    // Named by the reason and focused, which announces it (no role="alert" too).
    const reason = panel.getByRole("group", { name: refusal });
    await expect(reason).toBeVisible();
    // Focus is on the refusal (its container), so the link is the next stop.
    await expect(page.locator("[data-payouts-error]")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.locator("[data-payouts-error]").getByRole("link", { name: "Set up payouts" })).toBeFocused();
    await expect(panel.getByRole("button", { name: "Publish…" })).toHaveAccessibleDescription(new RegExp(refusal.slice(0, 30)));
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
  organiser: Record<string, unknown> = {},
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
  }, organiser);
  await page.goto(`/dashboard/${draft.eventId}`);
  const form = page.locator("form").filter({ has: page.getByLabel("Title", { exact: true }) });
  await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Neon Static", { timeout: 30_000 });
  return { form, calls };
}

for (const vp of [
  { width: 375, height: 800 },
  { width: 1280, height: 900 },
]) {
  test.describe(`/dashboard/[eventId]: publishing at ${vp.width}px`, () => {
    test.use({ viewport: vp });

    test("Submit for review asks first (Cancel focused, Escape closes), then it's live, with a link to its page", async ({ page }) => {
      const { form, calls } = await openDraftToPublish(page, freeDraft("evt-e2e-publish"), (draft) => ({
        json: { ...draft, status: "published", ticketingLocked: true },
      }));
      // The top bar's Submit for review (Publish… before the Manage page) opens the Publish panel at its question.
      const open = page.getByRole("button", { name: "Submit for review" });
      await open.click();
      const question = form.getByRole("group", { name: "Publish this event now?" });
      await expect(question).toContainText("Your followers are emailed about it. Emails can’t be unsent.");
      await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
      // Escape closes the question, back to the panel's Publish… (its checklist above it); nothing is sent.
      const panel = page.getByRole("dialog", { name: "Publish", exact: true });
      const again = panel.getByRole("button", { name: "Publish…" });
      await page.keyboard.press("Escape");
      await expect(again).toBeFocused();
      expect(calls).toEqual([]);

      await again.click();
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
      // Live: the title can't be edited here any more.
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
      await page.getByRole("button", { name: "Submit for review" }).click();
      const question = form.getByRole("group", { name: "Send this event for review?" });
      await expect(question).toContainText("Events with a seat map are checked by a person before they go live.");
      await question.getByRole("button", { name: "Send for review" }).click();
      const outcome = page.getByRole("group", { name: "Sent for review" });
      await expect(outcome).toBeFocused();
      await expect(outcome).toContainText("Events with a seat map are checked by a person before they go live.");
      await expect(page.getByRole("heading", { level: 1, name: "Your submission" })).toBeVisible();
    });

    test("no profile picture: says so, focused, with the picture field under it; adding one there keeps the unsaved edit", async ({
      page,
    }) => {
      const saved: unknown[] = [];
      let uploads = 0;
      const { form, calls } = await openDraftToPublish(
        page,
        freeDraft("evt-e2e-no-picture"),
        (draft) => ({ json: { ...draft, status: "published" } }),
        { logoUrl: undefined },
      );
      // The new picture's upload, and the picture itself (registered last, so these answer first).
      await page.route("**/api/organisers/me/logo", (route) => {
        uploads += 1;
        return route.fulfill({
          json: { ownerUserId: "u1", organiserId: "org-demo", displayName: "Northside Noise", status: "approved", logoUrl: "/api/organisers/org-demo/logo?v=2" },
        });
      });
      await page.route("**/api/organisers/org-demo/logo**", (route) => route.fulfill({ contentType: "image/png", body: TINY_PNG }));
      page.on("request", (request) => {
        if (request.method() === "PATCH" && new URL(request.url()).pathname === "/api/events/evt-e2e-no-picture") saved.push(request.postDataJSON());
      });

      // An edit that isn't saved yet: the editor has no autosave, so leaving the page would lose it.
      await form.getByLabel("Title", { exact: true }).fill("Neon Static (late show)");
      await page.getByRole("button", { name: "Submit for review" }).click();
      const refusal = form.getByRole("group", { name: /^Add a profile picture before you publish or submit\./ });
      await expect(refusal).toBeFocused();
      await expect(form.getByRole("group", { name: "Publish this event now?" })).toHaveCount(0);
      const row = form.locator("[data-check='logo']");
      await expect(row).toHaveAttribute("data-state", "todo");
      await expect(row).toContainText("Profile picture");
      // Never a link away; the field is right under the refusal, its picker next in tab order.
      await expect(form.locator("a[href='/dashboard/profile#logo']")).toHaveCount(0);
      const field = form.locator("[data-editor-picture]");
      await expect(field).toHaveCount(1);
      await page.keyboard.press("Tab");
      await expect(page.locator("#organiser-logo")).toBeFocused();
      expect(calls).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

      await page.locator("#organiser-logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: TINY_PNG });
      await expect(field.getByRole("img", { name: "Your profile picture" })).toBeVisible({ timeout: 30_000 });
      expect(uploads).toBe(1);
      // Same page, the edit kept, nothing saved; the refusal has gone and the row's done.
      await expect(page).toHaveURL(/\/dashboard\/evt-e2e-no-picture$/);
      await expect(form.getByLabel("Title", { exact: true })).toHaveValue("Neon Static (late show)");
      await expect(refusal).toHaveCount(0);
      await expect(row).toHaveAttribute("data-state", "done");
      expect(calls).toEqual([]);

      // Now it publishes, with the edit.
      await form.getByRole("button", { name: "Publish…" }).click();
      await form.getByRole("group", { name: "Publish this event now?" }).getByRole("button", { name: "Publish now" }).click();
      await expect(page.getByRole("group", { name: "Published" })).toBeFocused();
      expect(calls).toEqual(["save", "publish"]);
      expect(saved.at(-1)).toEqual(expect.objectContaining({ title: "Neon Static (late show)" }));
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    });

    test("refused because it changed meanwhile: says so, focused, with Reload page", async ({ page }) => {
      const { form } = await openDraftToPublish(page, freeDraft("evt-e2e-changed"), () => ({
        status: 409,
        json: { error: "Changed.", code: "event_changed" },
      }));
      await page.getByRole("button", { name: "Submit for review" }).click();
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
    // Sheltüh's note (frame 807:11533's notice, in its "taken off" words).
    await expect(form.getByRole("heading", { name: "Taken off Sheltüh" })).toBeVisible();
    await expect(form.getByText(/From the Sheltüh team.*The photo isn't of this event\./)).toBeVisible();
    // Resubmit for review (the top bar) opens its panel with no question: Send for review there sends it.
    await page.getByRole("button", { name: "Resubmit for review" }).click();
    const panel = page.getByRole("dialog", { name: "Resubmit for review" });
    await expect(panel.getByRole("button", { name: "Publish…" })).toHaveCount(0);
    await panel.getByRole("button", { name: "Send for review" }).click();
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

      // No pin yet: Submit for review says so, by the venue (its panel is opened), which is focused; nothing is sent.
      await page.getByRole("button", { name: "Submit for review" }).click();
      await expect(page.getByRole("dialog", { name: "Venue", exact: true })).toBeVisible();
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
        // Back in the Venue panel, which the pin's own dialog sat over.
        await expect(dialog).toBeHidden();
        await expect(page.getByRole("dialog", { name: "Venue", exact: true })).toBeVisible();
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

      await closePanel(page, "Venue");
      await page.getByRole("button", { name: "Submit for review" }).click();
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

      await openPanel(page, /^Venue: /, "Venue");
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
      await closePanel(page, "Venue");
      await saveChanges(page);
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
      const title = page.getByLabel(EVENT_NAME, { exact: true });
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

      // The bar is on every step, in view, with 44px buttons: Save draft and Next: Tickets, Back and Next: Publish,
      // Back and Submit for review (frames 807:11955, 807:12112, 807:12226).
      const bar = page.locator("[data-edit-bar]");
      for (const [step, buttons] of [
        ["Event page", ["Save draft", "Next: Tickets"]],
        ["Tickets", ["Back", "Next: Publish"]],
        ["Publish", ["Back", "Submit for review"]],
      ] as const) {
        await showStep(page, step);
        await expect(bar).toBeInViewport({ ratio: 1 });
        await expect(bar.getByRole("button")).toHaveText([...buttons]);
        for (const box of await bar.getByRole("button").evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))) {
          expect(box).toBeGreaterThanOrEqual(44);
        }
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
      await expect(page.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });
      await showStep(page, "Tickets");
      // The Tickets step's bar has no Save draft (frame 807:12112): Enter in a field still saves.
      await page.getByLabel("Price (A$)").fill("0.5");
      await page.getByLabel("Price (A$)").press("Enter");

      // The first bad field is on the Event page step: it's shown and focused.
      await expect(page.getByLabel(EVENT_NAME, { exact: true })).toBeFocused();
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
      await expect(page.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });
      const frame = page.frameLocator("iframe[title='Event page preview']");
      const column = page.getByRole("complementary", { name: "Event page preview" });

      if (desktop) {
        // From 1280px the steps have the frames' Preview column (807:11955): the phone card, following the
        // draft, beside the form; the sheet's button is the column's place below 1280.
        await expect(column).toBeVisible();
        // The sheet's own button gives way to the column (whose card is the one way in from here).
        await expect(page.getByRole("button", { name: "Preview event page", exact: true }).filter({ visible: true })).toHaveCount(1);
        const card = column.locator("[data-phone-preview]");
        await expect(card).toContainText("Untitled event");
        await expect(card).toContainText("Date to be added");
        await page.getByLabel(EVENT_NAME, { exact: true }).fill("Neon Static");
        await expect(card).toContainText("Neon Static");
        // Hide / Show.
        await column.getByRole("button", { name: "Hide preview" }).click();
        await expect(card).toBeHidden();
        await column.getByRole("button", { name: "Show preview" }).click();
        await expect(card).toBeVisible();
        // The card opens the real event page, following the draft and not clickable.
        await column.getByRole("button", { name: "Preview event page" }).click();
        await expect(page.getByRole("dialog", { name: "Preview" })).toBeVisible();
        await expect(frame.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible({ timeout: 30_000 });
        await expect(frame.locator("[data-event-preview]")).toHaveJSProperty("inert", true);
        await closePreview(page);
        await expect(column.getByRole("button", { name: "Preview event page" })).toBeFocused();
        return;
      }

      // Below 1280px: no column, the real event page in a sheet.
      await expect(column).toHaveCount(0);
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
      await expect(page.getByRole("button", { name: "Preview event page", exact: true })).toBeFocused();

      // Opened again, it follows the draft.
      await page.getByLabel(EVENT_NAME, { exact: true }).fill("Neon Static");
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
      const panel = await openPanel(page, /^Tickets: /, "Tickets");
      await panel.getByLabel("Description (optional)").fill("Standing room, all four bands.");
      await closePanel(page, "Tickets");
      await openPreview(page);
      await expect(
        page.frameLocator("iframe[title='Event page preview']").getByText("Standing room, all four bands."),
      ).toBeVisible({ timeout: 15_000 });
      await closePreview(page);
      await saveChanges(page);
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

      // The formatting bar shows while the description is being written (frame 807:11475 draws none).
      const toolbar = page.getByRole("group", { name: "Format text" });
      await expect(toolbar).toBeHidden();
      await description.focus();
      await expect(toolbar).toBeVisible();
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

      await saveChanges(page);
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
      // On the Manage page the rows are under Show more (frame 807:11475).
      await page.getByRole("button", { name: "Show more" }).click();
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
      await saveChanges(page);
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
      await saveChanges(page);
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
    // The cover's Edit cover opens the photo's panel; the crop is under "Crop and home banner".
    await expect(page.getByRole("button", { name: "Edit cover" })).toBeVisible({ timeout: 30_000 });
    const panel = await openPanel(page, "Edit cover", "Photo and clip");
    await panel.getByText("Crop and home banner").click();
    const focus = page.getByRole("slider", { name: "Focus" });
    await expect(focus).toBeVisible({ timeout: 30_000 });
    await expect(focus).toHaveAttribute("aria-valuetext", "30% across, 40% down");

    await focus.focus();
    await page.keyboard.press("ArrowRight");
    await expect(focus).toHaveAttribute("aria-valuetext", "35% across, 40% down");
    const crops = page.locator("[data-focus-control] img[style*='object-position']");
    await expect(crops).toHaveCount(2);
    for (const crop of await crops.all()) await expect(crop).toHaveCSS("object-position", "35% 40%");

    await closePanel(page, "Photo and clip");
    await saveChanges(page);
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
    await expect(page.getByRole("button", { name: "Edit cover" })).toBeVisible({ timeout: 30_000 });
    const panel = await openPanel(page, "Edit cover", "Photo and clip");
    await panel.getByText("Crop and home banner").click();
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

    await closePanel(page, "Photo and clip");
    await saveChanges(page);
    await expect.poll(() => saved).toEqual([{ bannerFit: "whole" }]);
    await openPanel(page, "Edit cover", "Photo and clip");
    await expect(toggle).toBeChecked();
    await closePanel(page, "Photo and clip");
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
      await expect(page.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });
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
 * New event is full screen (FINAL frames 807:11955 and 807:12351: no organiser sidebar), so the form is
 * never squeezed: the steps sit in a row above it below 1280px, then a rail beside it, with the Preview
 * column from 1280 (`xl`). At every width the form is at least 560px wide.
 */
for (const vp of [
  { width: 1024, height: 900 },
  { width: 1100, height: 900 },
  { width: 1440, height: 900 },
]) {
  test(`/dashboard/new at ${vp.width}px: full screen, and the form is at least 560px wide`, async ({ page }) => {
    await page.setViewportSize(vp);
    await signedInAsOrganiser(page);
    await page.goto("/dashboard/new");
    await expect(page.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.locator("[data-organiser-sidebar]")).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Event page preview" })).toHaveCount(vp.width >= 1280 ? 1 : 0);
    expect((await page.locator("[data-step-panel='1']").boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(560);
    const steps = await page
      .getByRole("navigation", { name: "Event steps" })
      .getByRole("button")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    // A row of three below 1280; a rail (one under another) from it.
    if (vp.width >= 1280) expect(steps[1].y).toBeGreaterThan(steps[0].y);
    else expect(steps[1].x).toBeGreaterThan(steps[0].x);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

/**
 * The New event steps' segmented controls show what's chosen as a black fill, drawn from the value (not CSS
 * :has(), which some browsers lack). Regression: with only a free ticket the Booking fee showed neither option
 * chosen and a click looked like it did nothing.
 */
for (const vp of [
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
]) {
  test(`/dashboard/new at ${vp.width}px: Booking fee and Who can find this event? show the chosen option`, async ({ page }) => {
    await page.setViewportSize(vp);
    await signedInAsOrganiser(page);
    await page.goto("/dashboard/new");
    await expect(page.getByLabel(EVENT_NAME, { exact: true })).toBeVisible({ timeout: 30_000 });
    await showStep(page, "Tickets");

    const fee = page.getByRole("group", { name: "Who pays the booking fee" });
    const option = (name: string) => fee.locator("label").filter({ hasText: name });
    /** The option's fill: black when chosen, none otherwise. */
    const fill = (name: string) => option(name).locator("span").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    const BLACK = "rgb(0, 0, 0)";

    // The new event's ticket is free, and I absorb it is chosen to start (owner's decision, over the frames' Buyer pays).
    await expect(page.locator("#ticket-0-price")).toHaveValue("0");
    await expect(fee.getByRole("radio", { name: "I absorb it" })).toBeChecked();
    await expect(fee.getByRole("radio", { name: "Buyer pays" })).not.toBeChecked();
    expect(await fill("I absorb it")).toBe(BLACK);
    expect(await fill("Buyer pays")).not.toBe(BLACK);
    await expect(page.locator("#ticket-0-fee-policy")).toHaveValue("organiser-absorbs");

    await option("Buyer pays").click();
    await expect(fee.getByRole("radio", { name: "Buyer pays" })).toBeChecked();
    await expect(fee.getByRole("radio", { name: "I absorb it" })).not.toBeChecked();
    expect(await fill("Buyer pays")).toBe(BLACK);
    expect(await fill("I absorb it")).not.toBe(BLACK);
    // The ticket's own select follows.
    await expect(page.locator("#ticket-0-fee-policy")).toHaveValue("buyer-pays");

    await option("I absorb it").click();
    await expect(fee.getByRole("radio", { name: "I absorb it" })).toBeChecked();
    expect(await fill("I absorb it")).toBe(BLACK);
    await expect(page.locator("#ticket-0-fee-policy")).toHaveValue("organiser-absorbs");

    // Given a price, it keeps the choice: absorbed, buyers see the ticket price as is.
    await page.locator("#ticket-0-name").fill("Early bird");
    await page.locator("#ticket-0-price").fill("15");
    await expect(fee.getByRole("radio", { name: "I absorb it" })).toBeChecked();
    await expect(page.getByText("Buyers see one all-inclusive price: A$15 for Early bird.")).toBeVisible();
    // Buyer pays: the all-inclusive price includes the fee.
    await option("Buyer pays").click();
    await expect(fee.getByRole("radio", { name: "Buyer pays" })).toBeChecked();
    await expect(page.getByText("Buyers see one all-inclusive price: A$16.40 for Early bird.")).toBeVisible();

    await showStep(page, "Publish");
    const findable = page.getByRole("group", { name: "Who can find this event?" });
    await expect(findable.getByRole("radio", { name: "Public" })).toBeChecked();
    await expect(findable.getByRole("radio", { name: "Link only" })).toBeDisabled();
    const findFill = (name: string) =>
      findable.locator("label").filter({ hasText: name }).locator("span").first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await findFill("Public")).toBe(BLACK);
    expect(await findFill("Link only")).not.toBe(BLACK);
    expect(await findable.locator("label").filter({ hasText: "Link only" }).evaluate((el) => getComputedStyle(el).cursor)).toBe("not-allowed");
    await expect(page.getByText("Link only is coming soon.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}
