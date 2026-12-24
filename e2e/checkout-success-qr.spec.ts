import { expect, test, type Page } from "@playwright/test";

/**
 * The ticket page, /checkout/success (Latte's 1201 My ticket frames and
 * "UI / Ticket · 1201"; QR rules in docs/design/check-in.md §5.B), in a
 * real Chromium on `next dev`, with /api intercepted: the order lookup
 * returns a paid order with two real-format codes (and, separately, an
 * old-style code, a checked-in ticket and a refunded order). Proves the page
 * renders, on each ticket, the event's name, date and venue, a QR image and
 * the backup code as text, at the page's plate sizes and layout at 390, 768
 * and 1440 (Latte's frames: the ticket first, the details under it on phones,
 * beside it from 768), without sideways scrolling; and that the full-screen
 * ticket (the QR opens it) and the page's sheets open, trap focus and close. It does NOT prove the code
 * scans on a real phone or under a browser's automatic dark mode (§7: device
 * checks).
 */

const ORDER = {
  status: "paid",
  reference: "#7C1F2E0A",
  createdAt: "2027-02-14T22:41:00.000Z", // Mon 15 Feb, 9:41 am AEDT
  eventTitle: "Neon Static",
  eventSlug: "neon-static",
  eventStartsAt: "2027-03-06T09:00:00.000Z", // 8:00 pm AEDT
  eventEndsAt: "2027-03-06T12:30:00.000Z",
  venueName: "The Tote",
  suburb: "Collingwood",
  maskedEmail: "m***@example.com",
  subtotalCents: 6000,
  buyerFeeCents: 460,
  totalCents: 6460,
  tickets: [
    { ticketCode: "7KQM-2HXD", ticketTypeName: "General admission", checkedInAt: null },
    { ticketCode: "A2B3-C4D5", ticketTypeName: "General admission", checkedInAt: null },
  ],
};

async function stubApi(page: Page, order: unknown) {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/orders/by-session/ord_e2e") return route.fulfill({ status: 200, json: order });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

// The 1201 ticket's QR: the plain symbol (no quiet zone of its own: the paper is), 150 (6px modules) at every
// width. `ticket`: the ticket's own width.
const VIEWPORTS = [
  { name: "320px phone", width: 320, height: 568, plate: 150, ticket: 288 },
  { name: "390px phone", width: 390, height: 844, plate: 150, ticket: 358 },
  { name: "768px tablet", width: 768, height: 1024, plate: 150, ticket: 296 },
  { name: "1440px desktop", width: 1440, height: 900, plate: 150, ticket: 360 },
];

for (const vp of VIEWPORTS) {
  test(`at ${vp.name}, each ticket shows a ${vp.plate}px QR with its code as text`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubApi(page, ORDER);
    await page.goto("/checkout/success?session_id=ord_e2e");

    await expect(page.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible();
    // One ticket shows at a time, at every width: "Ticket 1 of 2" between Previous and Next.
    const tickets = page.getByRole("region", { name: "Your tickets" });
    for (const [i, { ticketCode }] of ORDER.tickets.entries()) {
      if (i > 0) {
        const next = tickets.getByRole("button", { name: "Next ticket" });
        await next.click();
        await expect(next).toBeFocused();
        await expect(next).toHaveAttribute("aria-disabled", "true");
      }
      await expect(tickets.getByText(`Ticket ${i + 1} of 2`, { exact: true })).toBeVisible();
      // The other ticket is hidden on screen (it prints).
      await expect(page.getByRole("img", { name: `QR code for ticket ${ORDER.tickets[1 - i].ticketCode}` })).toBeHidden();
      const qr = page.getByRole("img", { name: `QR code for ticket ${ticketCode}` });
      await qr.scrollIntoViewIfNeeded();
      await expect(qr).toBeVisible();
      await expect(page.getByText(ticketCode, { exact: true })).toBeVisible();
      const stub = page.getByRole("listitem").filter({ hasText: ticketCode });
      const ticket = stub.getByRole("article");
      await expect(ticket.getByText(`General admission · ${i + 1} of 2`, { exact: true })).toBeVisible();
      await expect(ticket.getByText("Neon Static", { exact: true })).toBeVisible();
      await expect(ticket.getByText("Sat 6 Mar · 8–11:30 pm", { exact: true })).toBeVisible();
      await expect(ticket.getByText(/^The Tote, Collingwood/)).toBeVisible();
      // The 1201 ticket: cream paper (in both themes), in its column's width.
      expect(await ticket.locator("[data-ticket-paper]").evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(255, 250, 231)");
      expect((await ticket.boundingBox())?.width).toBeCloseTo(vp.ticket, 0);

      const box = await qr.boundingBox();
      expect(box?.width).toBeCloseTo(vp.plate, 0);
      expect(box?.height).toBeCloseTo(vp.plate, 0);
      // Black modules on a white plate, whatever the page colours.
      expect(await qr.locator("rect").getAttribute("fill")).toBe("#ffffff");
      // The modules, black; no centre ü on the 1201 ticket (the frame's plain QR).
      const modules = qr.locator('path[data-qr="modules"]');
      expect(await modules.getAttribute("fill")).toBe("#000000");
      expect(await modules.evaluate((el) => getComputedStyle(el).fill)).toBe("rgb(0, 0, 0)");
      await expect(qr.locator('svg[data-qr="mark"]')).toHaveCount(0);
      expect(await qr.locator("rect").evaluate((el) => getComputedStyle(el).fill)).toBe("rgb(255, 255, 255)");
    }
    // The when line under the title.
    await expect(page.locator("[data-ticket-when-line]")).toHaveText("Sat 6 Mar · 8:00 – 11:30 pm AEDT");

    // The layout (Latte's frames): the ticket beside the details from 768; on phones the ticket first, then the
    // order line, the title and the cards. The ticket's QR opens it full screen, at every width.
    const ticketBox = await page.locator("article:visible").first().boundingBox();
    const titleBox = await page.getByRole("heading", { level: 1 }).boundingBox();
    const whenBox = await page.locator("[data-ticket-when-line]").boundingBox();
    if (!ticketBox || !titleBox || !whenBox) throw new Error("the ticket, the title and the when line should all be laid out");
    expect(whenBox.y).toBeGreaterThan(titleBox.y + titleBox.height - 1);
    if (vp.width >= 768) {
      expect(titleBox.x).toBeGreaterThan(ticketBox.x + ticketBox.width);
      // The details' top is the ticket's.
      expect(Math.abs(titleBox.y - ticketBox.y)).toBeLessThan(40);
    } else {
      expect(titleBox.y).toBeGreaterThan(ticketBox.y + ticketBox.height);
    }
    await expect(page.getByRole("button", { name: "Show ticket 2 of 2" })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// The paying browser's own order: the buyer's name (sent only with control of the order), the event's line on the
// ticket and its last entry (10:30 pm AEDT).
const NAMED_ORDER = {
  ...ORDER,
  eventListed: true,
  buyerName: "Alex Chen",
  ticketNote: "Be here. Be now. Phones stay in the pouch.",
  eventLastEntryAt: "2027-03-06T11:30:00.000Z",
};

for (const vp of VIEWPORTS.filter((v) => v.width === 390 || v.width === 1440)) {
  test(`at ${vp.name}, the ticket says the holder's name, the event's line and last entry`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubApi(page, NAMED_ORDER);
    await page.goto("/checkout/success?session_id=ord_e2e");

    await expect(page.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible();
    const ticket = page.getByRole("listitem").filter({ hasText: ORDER.tickets[0].ticketCode }).getByRole("article");
    await expect(ticket.getByText("Alex Chen · General admission · 1 of 2", { exact: true })).toBeVisible();
    const note = ticket.getByText(NAMED_ORDER.ticketNote, { exact: true });
    await expect(note).toBeVisible();
    // Under the title, inside the ticket's width.
    const titleBox = await ticket.getByText("Neon Static", { exact: true }).boundingBox();
    const noteBox = await note.boundingBox();
    const ticketBox = await ticket.boundingBox();
    if (!titleBox || !noteBox || !ticketBox) throw new Error("the title, the line and the ticket should be laid out");
    expect(noteBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
    expect(noteBox.x + noteBox.width).toBeLessThanOrEqual(ticketBox.x + ticketBox.width);
    await expect(ticket.getByText("Sat 6 Mar · 8–11:30 pm · Last entry 10:30 pm", { exact: true })).toBeVisible();

    if (vp.width < 768) {
      // The full-screen ticket says them too.
      await page.getByRole("button", { name: "Show ticket 1 of 2" }).click();
      const dialog = page.getByRole("dialog", { name: "Your ticket" });
      const shown = dialog.getByRole("article").filter({ hasText: ORDER.tickets[0].ticketCode });
      await expect(shown.getByText("Alex Chen · General admission · 1 of 2", { exact: true })).toBeVisible();
      await expect(shown.getByText(NAMED_ORDER.ticketNote, { exact: true })).toBeVisible();
      await expect(shown.getByText("Sat 6 Mar · 8–11:30 pm · Last entry 10:30 pm", { exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// The ticket's date and holder lines wrap only between their parts (FullTicket's Segments): at phone widths the date
// line with its last entry takes two lines, and no part is split ("pm" alone on a line) or starts a line with a dot.
for (const width of [320, 360, 390]) {
  test(`at ${width}px, the ticket's date and holder lines break only between their parts`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await stubApi(page, { ...NAMED_ORDER, buyerName: "Alexandra Konstantinopoulou" });
    await page.goto("/checkout/success?session_id=ord_e2e");
    const ticket = page.getByRole("listitem").filter({ hasText: ORDER.tickets[0].ticketCode }).getByRole("article");
    const when = ticket.locator("[data-ticket-when]");
    await expect(when).toHaveText("Sat 6 Mar · 8–11:30 pm · Last entry 10:30 pm");
    const who = ticket.locator("[data-ticket-who]");
    await expect(who).toHaveText("Alexandra Konstantinopoulou · General admission · 1 of 2");
    for (const line of [when, who]) {
      const layout = await line.evaluate((p) => {
        const lineHeight = parseFloat(getComputedStyle(p).lineHeight);
        const parts = Array.from(p.querySelectorAll("[data-ticket-part]")).map((part) => {
          const box = part.getBoundingClientRect();
          const dot = part.querySelector("[aria-hidden]")?.getBoundingClientRect();
          return { text: part.textContent, height: box.height, top: box.top, dotTop: dot?.top ?? box.top };
        });
        return { lineHeight, height: p.getBoundingClientRect().height, parts };
      });
      // More than one line here, so the breaks are being tested.
      expect(layout.height).toBeGreaterThan(layout.lineHeight * 1.5);
      for (const part of layout.parts) {
        // Each part on one line, its dot on that line too.
        expect(part.height, part.text ?? "").toBeLessThanOrEqual(layout.lineHeight + 1);
        expect(Math.abs(part.dotTop - part.top), part.text ?? "").toBeLessThanOrEqual(1);
      }
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test("on a phone, the ticket's QR opens it full screen for scanning; Next moves on; Escape returns to the QR", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubApi(page, ORDER);
  await page.goto("/checkout/success?session_id=ord_e2e");
  const show = page.getByRole("button", { name: "Show ticket 1 of 2" });
  await show.click();
  const dialog = page.getByRole("dialog", { name: "Your ticket" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Ticket 1 of 2", { exact: true })).toBeVisible();
  const qr = dialog.getByRole("img", { name: "QR code for ticket 7KQM-2HXD" });
  await expect(qr).toBeVisible();
  expect((await qr.boundingBox())?.width).toBeCloseTo(250, 0);
  // Focus is inside the dialog, and the page behind can't be reached.
  expect(await page.evaluate(() => document.activeElement?.closest("dialog") !== null)).toBe(true);
  await dialog.getByRole("button", { name: "Next ticket" }).click();
  await expect(dialog.getByText("Ticket 2 of 2", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("img", { name: "QR code for ticket A2B3-C4D5" })).toBeInViewport();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(show).toBeFocused();
});

for (const vp of [
  { name: "a bottom sheet on a phone", width: 390, height: 844 },
  { name: "a 480 dialog on a tablet", width: 768, height: 1024 },
]) {
  test(`Manage order opens ${vp.name}: focus stays inside, Escape closes it and focus goes back`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubApi(page, ORDER);
    await page.goto("/checkout/success?session_id=ord_e2e");
    // Ticket details' total, to the cent.
    await expect(page.getByText("A$64.60 incl. fees", { exact: true })).toBeVisible();
    const open = page.getByRole("button", { name: "Manage order" });
    await open.click();
    const sheet = page.getByRole("dialog", { name: "Manage order" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText("Order #7C1F2E0A · 2 tickets")).toBeVisible();
    await expect(sheet.getByRole("link", { name: /Request a refund/ })).toBeVisible();
    await expect(sheet.getByRole("button", { name: /View receipt/ })).toBeVisible();
    // Once it has slid in (a short transition, off with reduced motion).
    await expect.poll(async () => { const b = await sheet.boundingBox(); return b ? Math.round(b.y + b.height) : 0; }).toBeLessThanOrEqual(vp.height);
    await page.waitForTimeout(300);
    const box = await sheet.boundingBox();
    if (!box) throw new Error("the sheet should be laid out");
    if (vp.width < 768) {
      // Pinned to the bottom, full width, its height hugging the content.
      expect(box.width).toBeCloseTo(vp.width, 0);
      expect(box.y + box.height).toBeCloseTo(vp.height, 0);
      expect(box.height).toBeLessThan(vp.height / 2);
      await expect(sheet.getByRole("button", { name: "Close" })).toHaveCount(1);
    } else {
      expect(box.width).toBeCloseTo(480, 0);
      expect(box.x).toBeCloseTo((vp.width - 480) / 2, 0);
    }
    // Tab stays inside the sheet.
    for (let i = 0; i < 4; i += 1) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement?.closest("dialog") !== null)).toBe(true);
    }
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(open).toBeFocused();

    // View receipt: the order's lines, to the cent.
    await open.click();
    await sheet.getByRole("button", { name: /View receipt/ }).click();
    const receipt = page.getByRole("dialog", { name: "Receipt" });
    await expect(receipt.getByText("Ordered")).toBeVisible();
    await expect(receipt.getByText("Mon 15 Feb 2027")).toBeVisible();
    await expect(receipt.getByText("2 × General admission")).toBeVisible();
    await expect(receipt.getByText("A$64.60", { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(receipt).toBeHidden();
  });
}

test("a checked-in ticket says when, and keeps its QR", async ({ page }) => {
  await stubApi(page, {
    ...ORDER,
    tickets: [{ ...ORDER.tickets[0], checkedInAt: "2027-03-06T09:42:00.000Z" }, ORDER.tickets[1]],
  });
  await page.goto("/checkout/success?session_id=ord_e2e");
  const first = page.getByRole("listitem").filter({ hasText: "7KQM-2HXD" });
  // In words, on the orange stamp over the (dimmed) QR, with the door's time.
  await expect(first.getByText(/Checked in$/)).toBeVisible();
  await expect(first.getByText(/^(Sat 6 Mar( 2027)?, )?8:42 pm · Enjoy the night$/)).toBeVisible();
  await expect(first.getByRole("img", { name: "QR code for ticket 7KQM-2HXD" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "A2B3-C4D5" }).getByText("Checked in")).toHaveCount(0);
  // Codes are the one place mono stays (owner decision, 13 Nov 2026): the backup code and the order
  // reference in IBM Plex Mono, so 0/O and 1/l read apart; the label above the code is Instrument Sans.
  const mono = (el: Element) => getComputedStyle(el).fontFamily;
  expect(await first.getByText("7KQM-2HXD", { exact: true }).evaluate(mono)).toMatch(/^"IBM Plex Mono", /);
  expect(await first.getByText(/Enjoy the night$/).evaluate(mono)).toMatch(/^"Instrument Sans", /);
  expect(await page.getByText("Order #7C1F2E0A Confirmed", { exact: true }).evaluate(mono)).toMatch(/^"IBM Plex Mono", /);
});

test("a code that isn't a real one shows as text only, with no QR", async ({ page }) => {
  await stubApi(page, { ...ORDER, tickets: [{ ticketCode: "ABC123", ticketTypeName: "General admission", checkedInAt: null }] });
  await page.goto("/checkout/success?session_id=ord_e2e");
  await expect(page.getByText("ABC123", { exact: true })).toBeVisible();
  await expect(page.getByRole("img", { name: /QR code for ticket/ })).toHaveCount(0);
});

test("a refunded order shows the refund message and no QR or code", async ({ page }) => {
  await stubApi(page, { ...ORDER, status: "refunded", refundReason: "refunded", tickets: [] });
  await page.goto("/checkout/success?session_id=ord_e2e");
  await expect(page.getByText("This order has been refunded")).toBeVisible();
  await expect(page.getByRole("img", { name: /QR code for ticket/ })).toHaveCount(0);
  await expect(page.getByText("7KQM-2HXD")).toHaveCount(0);
  await expect(page.getByText("The Tote, Collingwood")).toHaveCount(0);
});

// The wallet badges (Latte's 1201 frames; docs/wallet-setup.md, "Official badges"): side by side under the ticket,
// each centred in half the row and 48px tall at its own proportions (Apple's about 152 wide, Google's 174). Where a
// half is narrower than that (a 320px phone), a badge scales down inside its 48px box, never stretched or cropped.
// No sideways scrolling.
for (const vp of [
  { name: "320px phone", width: 320, height: 568, apple: 140, google: 140 },
  { name: "390px phone", width: 390, height: 844, apple: 151.8, google: 173.7 },
  { name: "desktop", width: 1440, height: 900, apple: 151.8, google: 173.7 },
]) {
  test(`at ${vp.name}, the Apple and Google Wallet badges sit side by side, 48px tall`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubApi(page, { ...ORDER, tickets: [ORDER.tickets[0]], wallet: { apple: true, google: true } });
    await page.goto("/checkout/success?session_id=ord_e2e");
    const apple = page.getByRole("link", { name: "Add to Apple Wallet" }).getByRole("img");
    const google = page.getByRole("link", { name: "Add to Google Wallet" }).getByRole("img");
    await apple.scrollIntoViewIfNeeded();
    for (const img of [apple, google]) await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    const a = await apple.boundingBox();
    const g = await google.boundingBox();
    if (!a || !g) throw new Error("a wallet badge isn't laid out");
    expect(a.height).toBeCloseTo(48, 1);
    expect(g.height).toBeCloseTo(48, 1);
    expect(a.width).toBeCloseTo(vp.apple, 0);
    expect(g.width).toBeCloseTo(vp.google, 0);
    expect(await apple.evaluate((el) => getComputedStyle(el).objectFit)).toBe("contain");
    expect(g.x).toBeGreaterThan(a.x + a.width);
    expect(g.y).toBeCloseTo(a.y, 1);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}


// The details beside (or under) the ticket, in Latte's order: the title, Tell people you're going, Add to calendar,
// Getting there, Before you go, Ticket details and the help line, readable from 320 without sideways scrolling.
for (const vp of [
  { name: "320px phone", width: 320, height: 640 },
  { name: "1280 desktop", width: 1280, height: 900 },
]) {
  test(`at ${vp.name}, the details follow the frame's order: share, calendar, getting there, Before you go, Ticket details`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await stubApi(page, {
      ...NAMED_ORDER,
      refundPolicy: "no_change_of_mind",
      beforeYouGo: [
        { label: "Entry", value: "7:30 pm – 10:30 pm" },
        { label: "Age", value: "18+ · Photo ID required" },
      ],
    });
    await page.goto("/checkout/success?session_id=ord_e2e");
    await expect(page.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible();
    const share = page.locator("[data-share-box]");
    await expect(share.getByRole("heading", { level: 2, name: "Tell people you’re going" })).toBeVisible();
    await expect(share.getByRole("button", { name: "Share to story" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Add to calendar" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Getting there" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Directions to The Tote" })).toBeVisible();
    await expect(page.getByRole("link", { name: "View event page" })).toHaveAttribute("href", "/events/neon-static");
    await expect(page.getByRole("heading", { level: 2, name: "Before you go" })).toBeVisible();
    await expect(page.getByText("A$64.60 incl. fees", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Need a hand\?/)).toContainText("No refunds for change of mind — you’re still covered by Australian Consumer Law.");
    // In the frame's order, down the details column.
    const top = async (name: string) => (await page.getByRole("heading", { level: 2, name }).boundingBox())?.y ?? 0;
    const titleTop = (await page.getByRole("heading", { level: 1 }).boundingBox())?.y ?? 0;
    expect(titleTop).toBeLessThan(await top("Tell people you’re going"));
    expect(await top("Tell people you’re going")).toBeLessThan(await top("Add to calendar"));
    expect(await top("Add to calendar")).toBeLessThan(await top("Getting there"));
    expect(await top("Getting there")).toBeLessThan(await top("Before you go"));
    expect(await top("Before you go")).toBeLessThan(await top("Ticket details"));
    // Every button and link in the details is at least 24px tall (WCAG 2.2 target size); the support address in a
    // sentence is inline (the criterion's exception).
    for (const target of await page.locator('[data-ticket-details] a:visible:not([href^="mailto:"]), [data-ticket-details] button:visible').all()) {
      expect((await target.boundingBox())?.height ?? 0, await target.evaluate((el) => el.outerHTML.slice(0, 120))).toBeGreaterThanOrEqual(24);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

// A phone (a touch screen): More ways offers Messages beside WhatsApp and Email; the page reads the ticket, then the
// details (the order line and title, then the cards), in focus order too.
test.describe("on a touch phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("More ways offers Messages; the source (and focus) order is the ticket, then the title, then the details", async ({ page }) => {
    await stubApi(page, NAMED_ORDER);
    await page.goto("/checkout/success?session_id=ord_e2e");
    await expect(page.getByRole("heading", { level: 1, name: "Neon Static" })).toBeVisible();
    await page.locator("[data-share-box]").getByRole("button", { name: "More ways" }).click();
    const more = page.getByRole("dialog", { name: "More ways to share" });
    const messages = more.getByRole("link", { name: /Messages/ });
    await expect(messages).toBeVisible();
    expect((await messages.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24);
    await page.keyboard.press("Escape");
    const order = await page.evaluate(() => {
      const all = Array.from(document.querySelectorAll("h1, [data-show-ticket], [data-ticket-details] button"));
      const at = (selector: string) => all.indexOf(document.querySelector(selector) as Element);
      return { show: at("[data-show-ticket]"), h1: at("h1"), firstDetail: at("[data-ticket-details] button") };
    });
    expect(order.show).toBe(0);
    expect(order.show).toBeLessThan(order.h1);
    expect(order.h1).toBeLessThan(order.firstDetail);
  });
});
