import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import type { EventAlbumPage, EventAlbumSummary, EventChatMe, EventChatState, EventPhoto } from "@/lib/api/types";
import { sampleEvents } from "@/lib/sample-events";

/**
 * The event album in a real browser (live mode with NEXT_PUBLIC_EVENT_CHAT, NEXT_PUBLIC_EVENT_ALBUM_VIEWING and
 * NEXT_PUBLIC_EVENT_ALBUM on; every /api/* request, and the storage's upload address, answered here): the grid, the
 * viewer's keyboard and focus, reporting a photo, adding one (shrunk in the browser, PUT, added), a HEIC the browser
 * can't open, the host's hidden photo, and the chat's way in, at 390 and 1440, with axe. Photos are the site's own
 * sample images.
 */

const EVENT_ID = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ORG = "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11";
const HOUR = 3_600_000;
const IMAGES = ["/events/dj-crate-digging.jpg", "/events/gallery-opening.jpg", "/events/street-market.jpg", "/events/record-shop-dj.jpg"];
const SAMPLE_JPEG = path.join(process.cwd(), "public/events/street-market.jpg");

function publicEvent(): PublicEvent {
  const event = sampleEvents.find((e) => e.slug === "neon-static");
  if (!event) throw new Error("no sample neon-static");
  const start = Date.now() - HOUR;
  return {
    organiserId: ORG,
    eventId: EVENT_ID,
    slug: event.slug,
    title: event.title,
    description: event.description,
    category: event.category,
    venueName: event.venueName,
    venueAddress: event.venueAddress,
    suburb: event.suburb,
    startsAt: new Date(start).toISOString(),
    endsAt: new Date(start + 4 * HOUR).toISOString(),
    organiserName: "Here & Now",
    imageUrl: event.imageUrl,
    ticketTypes: event.ticketTypes,
    soldOut: false,
    ticketingMode: "sheltuh",
    externalFree: false,
    externalProvider: null,
  };
}

function summary(over: Partial<EventAlbumSummary> = {}): EventAlbumSummary {
  const start = Date.now() - HOUR;
  return {
    enabled: true,
    locked: false,
    uploadsOpenAt: new Date(start - HOUR).toISOString(),
    uploadsCloseAt: new Date(start + 76 * HOUR).toISOString(),
    deletesAt: new Date(start + 94 * 24 * HOUR).toISOString(),
    photoCount: 4,
    yourPhotoCount: 0,
    uploadsLeft: 30,
    canUpload: true,
    ...over,
  };
}

function state(me: Partial<EventChatMe>, album: EventAlbumSummary): EventChatState {
  const start = Date.now() - HOUR;
  return {
    eventId: EVENT_ID,
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: new Date(start - 24 * HOUR).toISOString(),
    postingClosesAt: new Date(start + 28 * HOUR).toISOString(),
    deletesAt: new Date(start + 94 * 24 * HOUR).toISOString(),
    memberCount: 128,
    me: { member: true, isHost: false, canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0, chatMemberId: "me", ...me },
    album,
  };
}

const MIA = { chatMemberId: "mia", displayName: "Mia T.", isHost: false };
const JO = { chatMemberId: "jo", displayName: "Jo", isHost: false };
const ME = { chatMemberId: "me", displayName: "Sam K.", isHost: false };

function photo(seq: number, uploader = MIA, over: Partial<EventPhoto> = {}): EventPhoto {
  const image = IMAGES[(seq - 1) % IMAGES.length];
  return {
    photoId: `p${seq}`,
    seq,
    width: 1600,
    height: 1200,
    addedAt: new Date(Date.now() - (10 - seq) * 60_000).toISOString(),
    uploader,
    fromYou: uploader === ME,
    thumbUrl: image,
    fullUrl: image,
    downloadUrl: `/api/events/${EVENT_ID}/album/p${seq}/download`,
    ...over,
  };
}

async function signedIn(page: Page) {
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
      email: "sam@example.com",
      email_confirmed_at: new Date(now - 300 * 24 * HOUR).toISOString(),
      app_metadata: { provider: "email" },
      user_metadata: {},
      created_at: new Date(now - 300 * 24 * HOUR).toISOString(),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
}

interface AlbumMock {
  me: Partial<EventChatMe>;
  summary: EventAlbumSummary;
  photos: EventPhoto[];
  uploads: unknown[];
  puts: { contentType: string | null; bytes: number }[];
  adds: unknown[];
  reports: unknown[];
  unhides: string[];
}

async function mockApi(page: Page, mock: AlbumMock) {
  const chat = `/api/events/${EVENT_ID}/chat`;
  const album = `/api/events/${EVENT_ID}/album`;
  // The storage's upload address (same origin here, so the page's CSP allows it as it allows the R2 bucket).
  await page.route("**/r2-mock/**", async (route) => {
    const request = route.request();
    mock.puts.push({ contentType: request.headers()["content-type"] ?? null, bytes: request.postDataBuffer()?.length ?? 0 });
    return route.fulfill({ status: 200, body: "" });
  });
  await page.route("**/api/**", (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const p = url.pathname;
    if (p === "/api/events/slug/neon-static") return route.fulfill({ json: publicEvent() });
    if (p === chat && method === "GET") return route.fulfill({ json: state(mock.me, mock.summary) });
    if (p === `${chat}/messages`) {
      return route.fulfill({ json: { items: [], nextAfter: 0, hasMore: false, removedSince: [], serverTime: new Date().toISOString() } });
    }
    if (p === album && method === "GET") {
      const after = url.searchParams.get("after");
      const items = after ? mock.photos.filter((x) => x.seq > Number(after)) : mock.photos;
      const body: EventAlbumPage = {
        items,
        nextAfter: mock.photos[0]?.seq ?? 0,
        hasMore: false,
        removedSince: [],
        serverTime: new Date().toISOString(),
        ...(after ? {} : { album: { ...mock.summary, photoCount: mock.photos.length } }),
      };
      return route.fulfill({ json: body });
    }
    if (p === `${album}/uploads` && method === "POST") {
      mock.uploads.push(request.postDataJSON());
      const n = mock.uploads.length;
      return route.fulfill({
        status: 201,
        json: {
          uploadId: `u${n}`,
          url: `${url.origin}/r2-mock/staged/${n}`,
          headers: { "content-type": "image/jpeg" },
          expiresAt: new Date(Date.now() + 900_000).toISOString(),
          maxBytes: 8 * 1024 * 1024,
        },
      });
    }
    if (p === album && method === "POST") {
      const body = request.postDataJSON() as { uploadId: string; caption?: string };
      mock.adds.push(body);
      const added = photo((mock.photos[0]?.seq ?? 0) + 1, ME, body.caption ? { caption: body.caption } : {});
      mock.photos = [added, ...mock.photos];
      return route.fulfill({ status: 201, json: added });
    }
    const unhide = p.match(/\/album\/([^/]+)\/unhide$/);
    if (unhide && method === "POST") {
      mock.unhides.push(unhide[1]);
      return route.fulfill({ status: 204 });
    }
    if (p === "/api/reports" && method === "POST") {
      mock.reports.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: { reportId: "r1", createdAt: new Date().toISOString() } });
    }
    if (p === "/api/profiles/me") return route.fulfill({ json: { displayName: "Sam K.", suspended: false, createdAt: "", updatedAt: "" } });
    if (p === "/api/me/tickets") return route.fulfill({ json: { items: [], counts: { upcoming: 0, past: 0 } } });
    if (p === "/api/conversations") return route.fulfill({ json: { items: [] } });
    if (p === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (p === "/api/me") return route.fulfill({ json: { upcomingCount: 1 } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
}

function newMock(over: Partial<AlbumMock> = {}): AlbumMock {
  return {
    me: {},
    summary: summary(),
    photos: [photo(4, JO, { caption: "Doors at 8" }), photo(3), photo(2, JO), photo(1)],
    uploads: [],
    puts: [],
    adds: [],
    reports: [],
    unhides: [],
    ...over,
  };
}

async function axe(page: Page, include?: string) {
  await page.addScriptTag({ path: path.join(process.cwd(), "node_modules/axe-core/axe.min.js") });
  const violations = await page.evaluate(async (selector) => {
    const w = window as unknown as {
      axe: {
        run: (
          context: unknown,
          options: unknown,
        ) => Promise<{ violations: { id: string; impact: string; nodes: { target: string[] }[] }[] }>;
      };
    };
    const result = await w.axe.run(selector ?? document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] } });
    return result.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
  }, include);
  expect(violations).toEqual([]);
}

/** The viewer's "2 of 4" (its live region may say the same words). */
function counter(page: Page) {
  return page.getByRole("dialog", { name: "Photo viewer" }).getByRole("paragraph").filter({ hasText: / of \d+$/ }).first();
}

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

const albumUrl = `/messages/events/${EVENT_ID}/photos?event=neon-static`;

test.describe("event album at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a member browses the grid, pages the viewer by keyboard, and reports a photo they're in", async ({ page }) => {
    const mock = newMock();
    await signedIn(page);
    await mockApi(page, mock);
    await page.goto(albumUrl);

    const grid = page.getByRole("list", { name: "Photos from Neon Static" });
    await expect(grid.getByRole("button")).toHaveCount(4, { timeout: 30_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Photos" })).toBeVisible();
    // Its name contains the word it shows (WCAG 2.5.3).
    await expect(page.getByRole("button", { name: "More album options" })).toContainText("More");
    await expect(page.getByText("Neon Static · ")).toContainText("4 photos");
    await expect(grid.getByRole("button", { name: "Doors at 8, added by Jo" }).getByRole("img")).toHaveAttribute("alt", "Doors at 8");
    await noSidewaysScroll(page);
    await axe(page, "main");

    // The viewer: the counter takes focus; → pages; Escape closes and focus goes back to the tile it's on.
    await grid.getByRole("button", { name: "Photo 2 of 4, added by Mia T." }).click();
    const viewer = page.getByRole("dialog", { name: "Photo viewer" });
    await expect(viewer).toBeVisible();
    await expect(counter(page)).toHaveText("2 of 4");
    await expect(counter(page)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(counter(page)).toHaveText("3 of 4");
    await expect(viewer.getByRole("img", { name: "Photo by Jo" })).toBeVisible();
    await axe(page, "dialog[open]");
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(grid.getByRole("button", { name: "Photo 3 of 4, added by Jo" })).toBeFocused();

    // Report from the viewer: Photo options (a sheet below 640), Report photo, a reason, Send report.
    await grid.getByRole("button", { name: "Doors at 8, added by Jo" }).click();
    await viewer.getByRole("button", { name: "Photo options" }).click();
    await page.getByRole("menuitem", { name: "Report photo" }).click();
    const report = page.getByRole("dialog", { name: "Report photo" });
    await expect(report).toBeVisible();
    // The viewer stays open under the sheet.
    await expect(viewer).toBeVisible();
    await report.getByLabel("I’m in it and want it removed").check();
    await axe(page, "dialog[open]:last-of-type");
    await report.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("Thanks. The photo is hidden while we review it.")).toBeVisible();
    expect(mock.reports).toEqual([{ albumPhotoId: "p4", reason: "includes_me" }]);
    await page.getByRole("button", { name: "Done" }).click();
    // It's gone from their album; the viewer shows the next one, focus on its counter (as after a delete).
    await expect(counter(page)).toHaveText("1 of 3");
    await expect(counter(page)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(grid.getByRole("button")).toHaveCount(3);
  });

  test("a member adds a photo: shrunk in the browser, PUT to the storage, added with its caption; a HEIC says why not", async ({ page }) => {
    const mock = newMock();
    await signedIn(page);
    await mockApi(page, mock);
    await page.goto(albumUrl);
    const grid = page.getByRole("list", { name: "Photos from Neon Static" });
    await expect(grid.getByRole("button")).toHaveCount(4, { timeout: 30_000 });

    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add photos" }).click();
    await (
      await chooser
    ).setFiles([
      { name: "street-market.jpg", mimeType: "image/jpeg", buffer: readFileSync(SAMPLE_JPEG) },
      // Not a photo this browser can open, named as an iPhone's.
      { name: "IMG_0042.HEIC", mimeType: "image/heic", buffer: Buffer.from("not really a heic file") },
    ]);
    const review = page.getByRole("dialog", { name: "Add 2 photos" });
    await expect(review).toBeVisible();
    await review.getByRole("textbox", { name: /Caption \(optional\)\s*for photo 1/ }).fill("Market stalls before the doors");
    await axe(page, "dialog[open]");
    await review.getByRole("button", { name: "Add 2 photos" }).click();

    const tray = page.getByRole("region", { name: /added|Adding/ });
    await expect(tray.getByText("1 couldn’t be added.")).toBeVisible({ timeout: 30_000 });
    await tray.getByRole("button", { name: "Details" }).click();
    await expect(tray.getByText("This browser can’t open HEIC photos. Save it as a JPEG, then add it.", { exact: true })).toBeVisible();
    await expect(tray.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "1 of 2");

    // The JPEG: asked for as a JPEG of its shrunk size, PUT with exactly that type and size, then added with the caption.
    expect(mock.uploads).toHaveLength(1);
    const asked = mock.uploads[0] as { contentType: string; sizeBytes: number };
    expect(asked.contentType).toBe("image/jpeg");
    expect(asked.sizeBytes).toBeGreaterThan(1000);
    expect(mock.puts).toEqual([{ contentType: "image/jpeg", bytes: asked.sizeBytes }]);
    expect(mock.adds).toEqual([{ uploadId: "u1", caption: "Market stalls before the doors" }]);
    await expect(grid.getByRole("button").first()).toHaveAccessibleName("Market stalls before the doors, added by you");
    await noSidewaysScroll(page);
    await axe(page, "main");
  });

  test("an empty album says so", async ({ page }) => {
    const mock = newMock({ photos: [] });
    await signedIn(page);
    await mockApi(page, mock);
    await page.goto(albumUrl);
    await expect(page.getByText("NO PHOTOS YET", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Add yours during or after the event.")).toBeVisible();
    await noSidewaysScroll(page);
    await axe(page, "main");
  });
});

test.describe("event album at 1440×1000", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test("the host sees a hidden photo marked and unhides it; the chat's rail leads to the album", async ({ page }) => {
    const mock = newMock({
      me: { isHost: true, chatMemberId: "host" },
      photos: [photo(4, JO, { caption: "Doors at 8" }), photo(3, MIA, { hidden: true }), photo(2, JO), photo(1)],
    });
    await signedIn(page);
    await mockApi(page, mock);
    await page.goto(`/messages/events/${EVENT_ID}?event=neon-static`);

    // The chat: Photos in the header, and with the sidebar folded away the rail's strip and See all photos.
    await expect(page.getByRole("link", { name: "Photos", exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Account sidebar" }).click();
    const rail = page.getByRole("complementary", { name: "About this event" });
    await expect(rail).toBeVisible();
    await expect(page.getByRole("link", { name: "Photos", exact: true })).toBeHidden();
    await expect(rail.getByText("4 photos")).toBeVisible();
    await expect(rail.getByRole("link", { name: "Doors at 8" })).toBeVisible();
    await axe(page, "main");
    await rail.getByRole("link", { name: "See all photos" }).click();

    const grid = page.getByRole("list", { name: "Photos from Neon Static" });
    await expect(grid.getByRole("button")).toHaveCount(4, { timeout: 30_000 });
    const hidden = grid.getByRole("button", { name: "Photo 2 of 4, added by Mia T., hidden from members" });
    await expect(hidden).toContainText("Hidden");
    await expect(hidden.getByRole("img")).toHaveCount(0);
    await noSidewaysScroll(page);
    await axe(page, "main");

    await hidden.click();
    const viewer = page.getByRole("dialog", { name: "Photo viewer" });
    await expect(viewer.getByText("Hidden from members.")).toBeVisible();
    await axe(page, "dialog[open]");
    await viewer.getByRole("button", { name: "Unhide" }).click();
    await expect(viewer.getByText("Hidden from members.")).toBeHidden();
    expect(mock.unhides).toEqual(["p3"]);
    // The Unhide button goes with the mark: focus moves to Photo options, not the page.
    await expect(viewer.getByRole("button", { name: "Photo options" })).toBeFocused();
    // Photo options from 640 is a menu: the host hides and reports others' photos.
    await viewer.getByRole("button", { name: "Photo options" }).click();
    await expect(page.getByRole("menu", { name: "Photo options" }).getByRole("menuitem")).toHaveText(["Hide photo", "Report photo"]);
    await page.keyboard.press("Escape");
    await expect(viewer.getByRole("button", { name: "Photo options" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(grid.getByRole("button", { name: "Photo 2 of 4, added by Mia T." })).toBeFocused();
  });
});

/** DELETE …/album/{id}: gone from the mock, 204; or the server's 409 while a report on it is open. */
async function withDelete(page: Page, mock: AlbumMock, underReview: string[] = []) {
  await page.route(`**/api/events/${EVENT_ID}/album/*`, (route) => {
    const request = route.request();
    if (request.method() !== "DELETE") return route.fallback();
    const id = new URL(request.url()).pathname.split("/").pop();
    if (id && underReview.includes(id)) {
      return route.fulfill({ status: 409, json: { error: "It's under review, so it can't be deleted yet.", code: "under_review" } });
    }
    mock.photos = mock.photos.filter((x) => x.photoId !== id);
    return route.fulfill({ status: 204 });
  });
}

test.describe("event album focus and failures at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("deleting your photo in the viewer: focus on the counter; one under review says why and stays", async ({ page }) => {
    const mock = newMock({ photos: [photo(4, JO, { caption: "Doors at 8" }), photo(3, ME), photo(2, ME), photo(1)] });
    await signedIn(page);
    await mockApi(page, mock);
    await withDelete(page, mock, ["p2"]);
    await page.goto(albumUrl);
    const grid = page.getByRole("list", { name: "Photos from Neon Static" });
    await expect(grid.getByRole("button")).toHaveCount(4, { timeout: 30_000 });

    await grid.getByRole("button", { name: "Photo 2 of 4, added by you" }).click();
    const viewer = page.getByRole("dialog", { name: "Photo viewer" });
    await viewer.getByRole("button", { name: "Photo options" }).click();
    await page.getByRole("menuitem", { name: "Delete photo" }).click();
    await page.getByRole("dialog", { name: "Delete this photo?" }).getByRole("button", { name: "Delete" }).click();
    await expect(counter(page)).toHaveText("2 of 3");
    await expect(counter(page)).toBeFocused();

    // Now on p2, which is under review.
    await viewer.getByRole("button", { name: "Photo options" }).click();
    await page.getByRole("menuitem", { name: "Delete photo" }).click();
    const confirm = page.getByRole("dialog", { name: "Delete this photo?" });
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(confirm.getByText("It’s under review, so it can’t be deleted yet.")).toBeVisible();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await expect(counter(page)).toHaveText("2 of 3");
    await page.keyboard.press("Escape");
    await expect(grid.getByRole("button")).toHaveCount(3);
  });

  test("the review's Remove moves focus to the next caption; the tray's focus goes to Add photos when it folds and on Cancel", async ({ page }) => {
    const mock = newMock();
    await signedIn(page);
    await mockApi(page, mock);
    await page.goto(albumUrl);
    const grid = page.getByRole("list", { name: "Photos from Neon Static" });
    await expect(grid.getByRole("button")).toHaveCount(4, { timeout: 30_000 });
    const jpeg = readFileSync(SAMPLE_JPEG);
    const add = page.getByRole("button", { name: "Add photos" });

    let chooser = page.waitForEvent("filechooser");
    await add.click();
    await (
      await chooser
    ).setFiles([
      { name: "a.jpg", mimeType: "image/jpeg", buffer: jpeg },
      { name: "b.jpg", mimeType: "image/jpeg", buffer: jpeg },
      { name: "c.jpg", mimeType: "image/jpeg", buffer: jpeg },
    ]);
    const review = page.getByRole("dialog", { name: "Add 3 photos" });
    await expect(review).toBeVisible();
    await review.getByRole("button", { name: "Remove photo 1, a.jpg" }).focus();
    await page.keyboard.press("Enter");
    const two = page.getByRole("dialog", { name: "Add 2 photos" });
    await expect(two.getByRole("textbox", { name: /for photo 1, b\.jpg/ })).toBeFocused();
    await two.getByRole("button", { name: "Add 2 photos" }).click();
    const tray = page.getByRole("region", { name: /added|Adding/ });
    await expect(tray.getByText("2 photos added")).toBeVisible({ timeout: 30_000 });
    await expect(tray).toBeFocused();
    await expect(tray).toBeHidden({ timeout: 10_000 });
    await expect(add).toBeFocused();

    // Cancel while the storage takes its time: said, the tray goes, focus on Add photos; nothing left to warn about.
    await page.route("**/r2-mock/**", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 8_000));
      return route.fulfill({ status: 200, body: "" }).catch(() => undefined);
    });
    chooser = page.waitForEvent("filechooser");
    await add.click();
    await (await chooser).setFiles([{ name: "d.jpg", mimeType: "image/jpeg", buffer: jpeg }]);
    await page.getByRole("dialog", { name: "Add 1 photo" }).getByRole("button", { name: "Add 1 photo" }).click();
    const going = page.getByRole("region", { name: /Adding/ });
    await expect(going.getByText("Keep this page open until they’re added.")).toBeVisible();
    await going.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("region", { name: /added|Adding/ })).toHaveCount(0);
    await expect(add).toBeFocused();
    expect(mock.adds).toHaveLength(2);
  });

  test("the next page failing (read on scroll) keeps its button as Try again, says so as an alert, and reads it; nothing scrolls sideways at 320", async ({ page }) => {
    const mock = newMock({ photos: [photo(5, JO, { caption: "Doors at 8" }), photo(4), photo(3, JO), photo(2)] });
    let older = 0;
    await signedIn(page);
    await mockApi(page, mock);
    await page.route(`**/api/events/${EVENT_ID}/album?*`, (route) => {
      const url = new URL(route.request().url());
      if (!url.searchParams.get("before")) return route.fallback();
      older += 1;
      if (older === 1) return route.fulfill({ status: 500, json: { error: "boom" } });
      const before: EventAlbumPage = { items: [photo(1, JO)], hasMore: false, removedSince: [], serverTime: new Date().toISOString() };
      return route.fulfill({ json: before });
    });
    await page.route(`**/api/events/${EVENT_ID}/album`, (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const body: EventAlbumPage = {
        items: mock.photos,
        nextAfter: 5,
        hasMore: true,
        removedSince: [],
        serverTime: new Date().toISOString(),
        album: { ...mock.summary, photoCount: 5 },
      };
      return route.fulfill({ json: body });
    });
    await page.goto(albumUrl);
    const grid = page.getByRole("list", { name: "Photos from Neon Static" });
    await expect(grid.getByRole("button")).toHaveCount(4, { timeout: 30_000 });
    // Four photos leave the end of the grid on screen, so the next page is read on its own: its failure is shown too.
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t load more photos." })).toBeVisible();
    expect(older).toBe(1);
    const again = page.getByRole("button", { name: "Try again" });
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(grid.getByRole("button")).toHaveCount(5);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn’t load more photos." })).toHaveCount(0);

    await page.setViewportSize({ width: 320, height: 700 });
    await noSidewaysScroll(page);
    await axe(page, "main");
  });
});
