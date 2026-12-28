import { expect, type Page } from "@playwright/test";

/**
 * Press the phone's sticky buy bar where it is, as a finger does. locator.click() can scroll the page first (the bar
 * sits in the page's scroll-padding), which brings the section's own Checkout on screen and sends the bar away before
 * the press lands.
 */
export async function pressBuyBar(page: Page): Promise<void> {
  const buy = page.locator("[data-buy-bar]").getByRole("button", { name: "Buy tickets" });
  await expect(buy).toBeVisible();
  const box = (await buy.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
