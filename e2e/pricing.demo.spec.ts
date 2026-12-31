import { expect, test } from "@playwright/test";

/** /pricing in the demo build (playwright.config.ts, "demo"): the same page, with nothing calling the API. */
test("the demo shows the plans without calling the API", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) calls.push(pathname);
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/pricing");
  await expect(page).toHaveTitle("Event Ticketing Fees & Pricing | Sheltüh");
  await expect(page.getByRole("heading", { level: 1, name: "Host for free." })).toBeVisible();
  await expect(page.getByRole("region", { name: "Pro" })).toBeVisible();
  await page.getByRole("group", { name: "Plan" }).getByRole("button", { name: "Enterprise" }).click();
  await expect(page.getByRole("region", { name: "Enterprise" })).toBeVisible();
  await expect(page.getByRole("table", { name: "Compare the features" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start hosting" })).toHaveAttribute("href", "/organisers");
  expect(calls).toEqual([]);
});
