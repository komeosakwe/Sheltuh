import { expect, test, type Page } from "@playwright/test";
import type { AdminLibrary, AdminLibraryCover, LibraryCover } from "@/lib/api/cover-library";
import type { AdminOrganiserRecord, OrganiserRecord } from "@/lib/api/types";

/**
 * The banner library in a real browser (docs/architecture/organiser-profiles.md, "Banner library"): an admin adds a banner at
 * /admin/banners (name and alt text required), hides and reorders it; a host picks one in their profile
 * editor; an admin changes a host's banner from the organiser queue. Live mode, signed in with a stored test
 * session (the Supabase URL is a local placeholder), every /api/* request answered here. The banner images
 * are flat test fills drawn here, not artwork.
 */

const DAY = 86_400_000;
const now = Date.now();

function fill(colour: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="320"><rect width="1120" height="320" fill="${colour}"/></svg>`;
}

function banner(id: string, name: string, extra: Partial<AdminLibraryCover> = {}): AdminLibraryCover {
  return {
    id,
    name,
    altText: `Flat ${name.toLowerCase()} test fill`,
    imageUrl: `/api/cover-library/${id}/image?v=1`,
    smallUrl: `/api/cover-library/${id}/image?size=small&v=1`,
    hidden: false,
    usedBy: 0,
    ...extra,
  };
}

const ORANGE_ID = "00000000-0000-4000-8000-0000000000b1";
const GREY_ID = "00000000-0000-4000-8000-0000000000b2";
const COLOURS: Record<string, string> = { [ORANGE_ID]: "#FF4800", [GREY_ID]: "#555555" };

async function signIn(page: Page, user: { id: string; email: string; admin?: boolean }) {
  const session = {
    access_token: "e2e.token.x",
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: Math.floor(now / 1000) + 31_536_000,
    refresh_token: "r",
    user: {
      id: user.id,
      aud: "authenticated",
      role: "authenticated",
      email: user.email,
      email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
      app_metadata: { provider: "email", ...(user.admin ? { role: "admin" } : {}) },
      user_metadata: {},
      created_at: new Date(now - 300 * DAY).toISOString(),
    },
  };
  await page.addInitScript((s) => localStorage.setItem("sb-127-auth-token", JSON.stringify(s)), session);
  await page.route("**/supabase-mock/**", (route) => route.fulfill({ status: 200, json: {} }));
}

/** Answers the routes every page shares; `own` gets the rest first. */
function common(path: string): { status?: number; json: unknown } | null {
  if (path === "/api/admin/summary") {
    return {
      json: {
        reportsOpen: { count: 0, oldestAt: null },
        eventsPending: { count: 0, soonestStartsAt: null, startingSoon: 0, startingSoonHours: 72 },
        organisersPending: { count: 0, oldestAt: null },
        emailsFailed: { count: 0 },
        emailsRetrying: { count: 0 },
        doorEvents: { count: 0, windowHours: 24 },
        eventsPublishedByOrganisers: { count: 0, windowHours: 72 },
      },
    };
  }
  if (path === "/api/conversations/unread") return { json: { count: 0 } };
  if (path === "/api/profiles/me") return { json: { displayName: "Sam", suspended: false } };
  if (path.startsWith("/api/favourites")) return { json: { items: [], ids: [] } };
  return null;
}

async function serveImages(page: Page) {
  await page.route("**/api/cover-library/*/image*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/")[3];
    return route.fulfill({ contentType: "image/svg+xml", body: fill(COLOURS[id] ?? "#999999") });
  });
}

test.describe("admin: the banner library", () => {
  test("says it isn't set up before the database update", async ({ page }) => {
    await signIn(page, { id: "u-admin", email: "admin@sheltuh.example", admin: true });
    await page.route("**/api/**", (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/api/admin/cover-library") return route.fulfill({ json: { setUp: false, items: [] } });
      const shared = common(path);
      return route.fulfill(shared ?? { status: 404, json: { error: "not mocked in e2e" } });
    });
    await page.goto("/admin/banners");
    await expect(page.getByRole("heading", { level: 1, name: "Banners" })).toBeVisible();
    await expect(page.getByText(/Banners aren’t set up yet/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Add banner" })).toHaveCount(0);
  });

  test("adds a banner (alt text required), hides it and reorders, by keyboard", async ({ page }) => {
    await signIn(page, { id: "u-admin", email: "admin@sheltuh.example", admin: true });
    let items: AdminLibraryCover[] = [banner(GREY_ID, "Grey")];
    const added: { name: string | null; altText: string | null; bytes: number }[] = [];
    const patches: unknown[] = [];
    const moves: unknown[] = [];
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      const method = route.request().method();
      const library = (): { json: AdminLibrary } => ({ json: { setUp: true, items } });
      if (path === "/api/admin/cover-library" && method === "GET") return route.fulfill(library());
      if (path === "/api/admin/cover-library" && method === "POST") {
        added.push({
          name: url.searchParams.get("name"),
          altText: url.searchParams.get("altText"),
          bytes: route.request().postDataBuffer()?.length ?? 0,
        });
        items = [...items, banner(ORANGE_ID, url.searchParams.get("name") ?? "")];
        return route.fulfill(library());
      }
      if (path === `/api/admin/cover-library/${ORANGE_ID}` && method === "PATCH") {
        const body = route.request().postDataJSON() as { hidden: boolean };
        patches.push(body);
        items = items.map((item) => (item.id === ORANGE_ID ? { ...item, ...body } : item));
        return route.fulfill(library());
      }
      if (path === `/api/admin/cover-library/${ORANGE_ID}/move`) {
        moves.push(route.request().postDataJSON());
        items = [...items].reverse();
        return route.fulfill(library());
      }
      const shared = common(path);
      return route.fulfill(shared ?? { status: 404, json: { error: "not mocked in e2e" } });
    });

    // Registered last, so it answers the images before the catch-all above.
    await serveImages(page);
    await page.goto("/admin/banners");
    await expect(page.getByRole("heading", { name: "Grey", level: 3 })).toBeVisible();
    await expect(page.getByRole("img", { name: "Flat grey test fill" })).toBeVisible();

    // Nothing is sent until the image, name and alt text are all there.
    await page.getByRole("button", { name: "Add banner" }).click();
    await expect(page.getByText("Enter alt text.")).toBeVisible();
    expect(added).toEqual([]);

    const png = Buffer.from(
      await page.evaluate(async () => {
        const canvas = document.createElement("canvas");
        canvas.width = 700;
        canvas.height = 200;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = "#ff4800";
        ctx.fillRect(0, 0, 700, 200);
        const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"));
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      }),
    );
    await page.getByLabel("Choose an image").setInputFiles({ name: "orange.png", mimeType: "image/png", buffer: png });
    await page.getByLabel("Name").fill("Orange");
    await page.getByLabel("Alt text").fill("Flat orange test fill");
    await page.getByLabel("Alt text").press("Tab");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Orange", level: 3 })).toBeVisible();
    expect(added).toEqual([{ name: "Orange", altText: "Flat orange test fill", bytes: expect.any(Number) }]);
    expect(added[0].bytes).toBeGreaterThan(0);
    await expect(page.getByRole("status").filter({ hasText: "Added “Orange”." })).toBeAttached();

    const orange = page.locator(`[data-banner="${ORANGE_ID}"]`);
    await orange.getByRole("button", { name: "Hide from hosts" }).focus();
    await page.keyboard.press("Enter");
    await expect(orange.getByText("Hidden from hosts", { exact: true })).toBeVisible();
    await expect(orange.getByRole("button", { name: "Show to hosts" })).toBeFocused();
    expect(patches).toEqual([{ name: "Orange", altText: "Flat orange test fill", hidden: true }]);

    await orange.getByRole("button", { name: "Move up" }).click();
    await expect(page.getByRole("heading", { level: 3 }).first()).toHaveText("Orange");
    expect(moves).toEqual([{ direction: "up" }]);
    await expect(page.locator(`#banner-${ORANGE_ID}-up`)).toBeFocused();
    await expect(page.locator(`#banner-${ORANGE_ID}-up`)).toHaveAttribute("aria-disabled", "true");
  });
});

test("a host picks a banner in their profile editor", async ({ page }) => {
  await signIn(page, { id: "u1", email: "hello@hereandnow.example" });
  const organiser: OrganiserRecord = {
    ownerUserId: "u1",
    organiserId: "org-1",
    displayName: "Here & Now Collective",
    contactEmail: "hello@hereandnow.example",
    description: "Phone-free nights.",
    categories: ["live-music"],
    status: "approved",
    logoUrl: "/api/organisers/org-1/logo?v=1",
    createdAt: new Date(now - 200 * DAY).toISOString(),
    updatedAt: new Date(now - 2 * DAY).toISOString(),
  };
  const choices: LibraryCover[] = [banner(ORANGE_ID, "Orange"), banner(GREY_ID, "Grey")].map(
    ({ id, name, altText, imageUrl, smallUrl }) => ({ id, name, altText, imageUrl, smallUrl }),
  );
  const picks: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/organisers/me") return route.fulfill({ json: organiser });
    if (path === "/api/organisers/me/cover-choices") return route.fulfill({ json: { items: choices, chosenId: null } });
    if (path === "/api/organisers/me/cover/library") {
      picks.push(route.request().postDataJSON());
      return route.fulfill({
        json: { ...organiser, coverUrl: "/api/organisers/org-1/cover?v=2", coverSmallUrl: "/api/organisers/org-1/cover?size=small&v=2" },
      });
    }
    if (path === "/api/organisers/org-1/cover") return route.fulfill({ contentType: "image/svg+xml", body: fill("#FF4800") });
    if (path === "/api/organisers/me/events") return route.fulfill({ json: { items: [] } });
    const shared = common(path);
    return route.fulfill(shared ?? { status: 404, json: { error: "not mocked in e2e" } });
  });

  await serveImages(page);
  await page.goto("/dashboard/profile");
  const picker = page.getByRole("region", { name: "Or choose one of our banners" });
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("img", { name: "Flat orange test fill" })).toBeVisible();
  const use = picker.getByRole("button", { name: "Use this banner" });
  await expect(use).toHaveCount(2);
  await use.first().focus();
  await page.keyboard.press("Enter");
  await expect(picker.getByText("Your banner now")).toBeFocused();
  expect(picks).toEqual([{ libraryCoverId: ORANGE_ID }]);
  await expect(page.getByRole("img", { name: "Your cover photo" })).toBeVisible();
});

test("an admin sets a host's banner from the library", async ({ page }) => {
  await signIn(page, { id: "u-admin", email: "admin@sheltuh.example", admin: true });
  const host: AdminOrganiserRecord = {
    ownerUserId: "u-org",
    organiserId: "org-1",
    displayName: "Neon Collective",
    contactEmail: "hello@neon.example",
    description: "Loud nights in small rooms.",
    categories: ["live-music"],
    status: "approved",
    createdAt: new Date(now - 30 * DAY).toISOString(),
    updatedAt: new Date(now - 30 * DAY).toISOString(),
    recentEdits: [],
  };
  const sets: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/admin/organisers") {
      return route.fulfill({ json: { items: url.searchParams.get("status") === "approved" ? [host] : [] } });
    }
    if (path === "/api/admin/organisers/org-1/cover-choices") {
      return route.fulfill({ json: { items: [banner(ORANGE_ID, "Orange"), banner(GREY_ID, "Grey", { hidden: true })], chosenId: null } });
    }
    if (path === "/api/admin/organisers/org-1/cover/library") {
      sets.push(route.request().postDataJSON());
      return route.fulfill({
        json: { ...host, coverUrl: "/api/organisers/org-1/cover?v=3", coverSmallUrl: "/api/organisers/org-1/cover?size=small&v=3" },
      });
    }
    if (path === "/api/organisers/org-1/cover") return route.fulfill({ contentType: "image/svg+xml", body: fill("#555555") });
    if (path === "/api/organisers/me") return route.fulfill({ status: 404, json: { error: "No organiser." } });
    const shared = common(path);
    return route.fulfill(shared ?? { status: 404, json: { error: "not mocked in e2e" } });
  });

  await serveImages(page);
  await page.goto("/admin/organisers?status=approved");
  await page.getByRole("button", { name: "Add banner…" }).click();
  await expect(page.getByText("Neon Collective’s banner")).toBeFocused();
  const panel = page.locator("[data-admin-banner]");
  await expect(panel.getByText("Hidden from hosts")).toBeVisible();
  await panel.getByRole("button", { name: "Use this banner" }).last().click();
  await expect(page.getByRole("button", { name: "Change banner…" })).toBeVisible();
  expect(sets).toEqual([{ libraryCoverId: GREY_ID }]);
  await expect(page.getByRole("button", { name: "Remove cover…" })).toBeVisible();
});
