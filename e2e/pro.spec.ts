import { expect, test, type Page } from "@playwright/test";
import {
  accessLogged,
  ADMIN_PRO,
  ADMIN_SUMMARY,
  adminPlan,
  adminRecord,
  COMPARE,
  FREE_ACCESS,
  finishedInsights,
  INSIGHTS,
  PLAN,
  PLANS,
  signedInHost,
} from "./pro-mocks";

/**
 * The Pro plan's screens: nothing new for a host with nothing switched on;
 * the reports on an event and events side by side; /dashboard/pro, to
 * Stripe's page and back; cancelling while suspended; an admin giving and
 * ending free access. Every request is mocked (e2e/pro-mocks.ts), Stripe's
 * pages too.
 */
/** Stands in for Stripe's own pages, on this address so nothing leaves the machine. */
const STRIPE = "/stand-in-for-stripe/";
const REPORT = "/dashboard/events/evt-4/analytics";

async function noSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
}

test.describe("a host with nothing switched on", () => {
  for (const [name, answer] of [
    ["on Free", { json: PLANS.free }],
    ["with no plans in the API", { status: 404, json: { error: "Not found" } }],
  ] as const) {
    test(`${name}: no page mentions Pro, and no report is asked for`, async ({ page }) => {
      const { asked } = await signedInHost(page, { [PLAN]: answer });
      for (const path of [REPORT, "/dashboard/analytics", "/dashboard/profile"]) {
        await page.goto(path);
        await expect(page.locator("main h1").first()).toBeVisible();
        await expect(page.getByRole("progressbar")).toHaveCount(0);
        await expect(page.locator("main")).not.toContainText(/\bPro\b|A\$19 a month/);
        await expect(page.locator("[data-pro-insights], [data-pro-note], [data-plan-settings], [data-plan-pointer]")).toHaveCount(0);
        await expect(page.locator('main a[href$="/dashboard/pro"], main a[href*="/compare"]')).toHaveCount(0);
      }
      await page.goto("/dashboard/pro");
      await expect(page.getByText("That page isn’t here.")).toBeVisible();
      expect(asked.filter((request) => request.includes("/insights"))).toEqual([]);
    });
  }
});

test.describe("the reports", () => {
  test("by keyboard: down to them from the top, and a chart's numbers opened", async ({ page }) => {
    await signedInHost(page, { [PLAN]: { json: PLANS.trial }, [INSIGHTS]: { json: finishedInsights() } });
    await page.goto(REPORT);
    const jump = page.getByRole("link", { name: "Pro insights" });
    await jump.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Pro insights" })).toBeInViewport();
    for (const name of ["Sales pace", "When tickets sell", "Arrivals", "Ticket releases"]) {
      await expect(page.getByRole("heading", { level: 3, name })).toBeVisible();
    }
    const numbers = page.locator("summary", { hasText: "Show the arrivals as a table" });
    await numbers.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("table", { name: "People let in, by time" })).toBeVisible();
  });

  test("fit a 320px phone with every table open", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await signedInHost(page, { [PLAN]: { json: PLANS.trial }, [INSIGHTS]: { json: finishedInsights() } });
    await page.goto(REPORT);
    const reports = page.locator("[data-pro-insights]");
    await expect(reports.getByRole("heading", { name: "Ticket releases" })).toBeVisible();
    await reports.locator("details").evaluateAll((all) => all.forEach((one) => one.setAttribute("open", "")));
    await noSidewaysScroll(page);
  });

  test("events side by side, from the overview", async ({ page }) => {
    await signedInHost(page, { [PLAN]: { json: PLANS.trial } });
    await page.goto("/dashboard/analytics");
    await page.getByRole("link", { name: "Compare events side by side" }).click();
    await page.getByRole("checkbox", { name: /Night Market Vol\. 4/ }).check();
    await page.getByRole("checkbox", { name: /Night Market Vol\. 3/ }).check();
    await page.getByRole("button", { name: "Compare" }).click();
    await expect(page).toHaveURL(/\/dashboard\/analytics\/compare\?events=evt-4,evt-3$/);
    await expect(page.getByRole("heading", { name: "Side by side" })).toBeFocused();
    await expect(page.getByRole("row", { name: /^Tickets sold 48 160$/ })).toBeVisible();
    await page.setViewportSize({ width: 320, height: 800 });
    await noSidewaysScroll(page);
  });

  test("events side by side, refused: said with the choice", async ({ page }) => {
    const message = "Tickets for Night Market Vol. 3 are sold on another site, so there are no sales to report on.";
    await signedInHost(page, { [PLAN]: { json: PLANS.trial }, [COMPARE]: { status: 409, json: { error: message, code: "external_ticketing" } } });
    await page.goto("/dashboard/analytics/compare?events=evt-4,evt-3");
    await expect(page.locator("main").getByRole("alert")).toHaveText(message);
    await expect(page.getByRole("checkbox", { name: /Night Market Vol\. 3/ })).toBeChecked();
  });
});

test.describe("/dashboard/pro", () => {
  test("getting Pro: to Stripe, back, and on once Stripe has said so", async ({ page }) => {
    let plan: unknown = PLANS.offered;
    await signedInHost(page, {
      [PLAN]: () => ({ json: plan }),
      "/api/organisers/me/plan/checkout": { json: { url: `${STRIPE}checkout` } },
    });
    await page.route(`**${STRIPE}*`, (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Stripe</h1>" }),
    );
    await page.goto("/dashboard/pro");
    await expect(page.getByText("Pro is A$19 a month.")).toBeVisible();
    await page.getByRole("button", { name: "Get Pro" }).click();
    await expect(page).toHaveURL(new RegExp(`${STRIPE}checkout$`));

    await page.goto("/dashboard/pro?checkout=done");
    await expect(page.getByText(/waiting for Stripe to confirm your payment/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Get Pro" })).toHaveCount(0);
    plan = PLANS.active;
    await expect(page.getByText("Thanks. Pro is on.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Manage billing" })).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard\/pro$/);
  });

  test("a suspended host finds their plan and can go to cancel it", async ({ page }) => {
    await signedInHost(
      page,
      {
        [PLAN]: { json: { ...PLANS.active, plan: "free", access: null } },
        "/api/organisers/me/plan/portal": { json: { url: `${STRIPE}billing` } },
      },
      { status: "rejected" },
    );
    await page.route(`**${STRIPE}*`, (route) =>
      route.fulfill({ contentType: "text/html", body: "<h1>Stripe</h1>" }),
    );
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Your plan" }).click();
    await page.getByRole("button", { name: "Manage billing" }).click();
    await expect(page).toHaveURL(new RegExp(`${STRIPE}billing$`));
  });
});

test("an admin gives free access, then ends it, and both are in the log", async ({ page }) => {
  const log: unknown[] = [];
  let free: typeof FREE_ACCESS | null = null;
  await signedInHost(
    page,
    {
      "/api/admin/summary": { json: ADMIN_SUMMARY },
      "/api/admin/organisers": () => ({ json: { items: [adminRecord({ recentEdits: log })] } }),
      [ADMIN_PRO]: () => ({ json: adminPlan(free ? PLANS.trial : PLANS.free, free) }),
      [`${ADMIN_PRO}/end`]: () => {
        free = null;
        log.unshift(accessLogged("2027-03-31", null, "Trial over"));
        return { json: adminPlan(PLANS.free) };
      },
    },
    { isAdmin: true },
  );
  await page.route(`**${ADMIN_PRO}`, (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    expect(route.request().postDataJSON()).toEqual({ until: "2027-03-31", reason: "Trial host" });
    free = FREE_ACCESS;
    log.unshift(accessLogged(null, "2027-03-31", "Trial host"));
    return route.fulfill({ json: adminPlan(PLANS.trial, FREE_ACCESS) });
  });
  await page.goto("/admin/organisers?status=approved");
  await page.getByRole("button", { name: "Pro plan for Night Market" }).click();
  await page.getByRole("button", { name: "Give free Pro access…" }).click();
  await page.getByLabel("Last day").fill("2027-03-31");
  await page.getByLabel(/^Reason/).fill("Trial host");
  await page.getByRole("button", { name: "Give free Pro access" }).click();
  await expect(page.getByText("Night Market has Pro free until 31 March 2027.")).toBeVisible();
  await page.getByText("Recent changes (1)").click();
  await expect(page.getByText("Until 31 March 2027", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "End free Pro access…" }).click();
  await expect(page.getByText("End Night Market’s free Pro access now?")).toBeVisible();
  await page.getByLabel(/^Reason/).fill("Trial over");
  await page.getByRole("button", { name: "End free Pro access" }).click();
  await expect(page.getByText("Ended Night Market’s free Pro access.")).toBeVisible();
  await expect(page.getByText("No free Pro access.")).toBeVisible();
  await expect(page.getByText("Recent changes (2)")).toBeVisible();
});
