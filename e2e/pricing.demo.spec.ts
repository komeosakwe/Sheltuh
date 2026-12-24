import { expect, test } from "@playwright/test";

/** /pricing in the demo build (playwright.config.ts, "demo"): the same page, with nothing calling the API. */
test("the demo shows the plans without calling the API", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) calls.push(pathname);
  });
  await page.goto("/pricing");
  await expect(page).toHaveTitle("Pricing for hosts — Sheltüh");
  for (const name of ["Free", "Pro", "Enterprise"]) {
    await expect(page.getByRole("region", { name, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: "Start hosting" })).toHaveAttribute("href", "/organisers/apply");
  expect(calls).toEqual([]);
});
