import path from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import type { PublicEvent } from "@/lib/api/public-events";
import type { EventChatMe, EventChatMessage, EventChatState, MyTicketsPage } from "@/lib/api/types";
import { sampleEvents } from "@/lib/sample-events";

/**
 * Event chat in a real browser (live mode, NEXT_PUBLIC_EVENT_CHAT=1, every /api/* request answered here):
 * joining with the rules, sending, reporting a message, and the host hiding one, at 390 and 1440, with axe.
 * Screenshots go to E2E_SCREENSHOT_DIR when it's set.
 */

const SHOTS = process.env.E2E_SCREENSHOT_DIR;
const EVENT_ID = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ORG = "8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11";
const HOUR = 3_600_000;

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: false });
}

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

function state(me: Partial<EventChatMe> = {}): EventChatState {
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
  };
}

function message(seq: number, minutesAgo: number, from: { id: string; name: string; host?: boolean; you?: boolean }, body: string): EventChatMessage {
  return {
    messageId: `m${seq}`,
    seq,
    body,
    sentAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    sender: { chatMemberId: from.id, displayName: from.name, isHost: from.host ?? false },
    fromYou: from.you ?? false,
  };
}

const HOST = { id: "host", name: "Here & Now", host: true };
const MIA = { id: "mia", name: "Mia T." };
const JORDAN = { id: "jordan", name: "Jordan L." };

function history(): EventChatMessage[] {
  return [
    message(1, 130, HOST, "Doors at 8. Line forms on Smith St, bring ID."),
    message(2, 95, MIA, "Anyone coming from Coburg?"),
    message(3, 94, MIA, "Leaving at 7"),
    message(4, 40, JORDAN, "Support act is on, it’s packed already"),
  ];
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

function tickets(): MyTicketsPage {
  const event = publicEvent();
  return {
    items: [
      {
        kind: "order",
        section: "upcoming",
        eventTitle: event.title,
        eventListed: true,
        eventSlug: event.slug,
        eventStartsAt: event.startsAt,
        eventEndsAt: event.endsAt,
        orderId: "o1",
        status: "paid",
        totalCents: 3200,
        ticketCount: 1,
        heldCount: 1,
        pendingCount: 0,
        checkedInCount: 0,
      },
    ],
    counts: { upcoming: 1, past: 0 },
  };
}

interface ChatMock {
  me: Partial<EventChatMe>;
  messages: EventChatMessage[];
  sent: unknown[];
  reports: unknown[];
  hides: string[];
  joins: number;
}

async function mockApi(page: Page, mock: ChatMock) {
  const chat = `/api/events/${EVENT_ID}/chat`;
  await page.route("**/api/**", (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const p = url.pathname;
    if (p === "/api/events/slug/neon-static") return route.fulfill({ json: publicEvent() });
    if (p === chat && method === "GET") return route.fulfill({ json: state(mock.me) });
    if (p === `${chat}/me` && method === "PUT") {
      mock.joins += 1;
      mock.me = { ...mock.me, member: true, canJoin: false, canPost: true, joinBlocked: undefined, chatMemberId: "me" };
      return route.fulfill({ json: state(mock.me) });
    }
    if (p === `${chat}/messages` && method === "GET") {
      const after = url.searchParams.get("after");
      const items = after ? mock.messages.filter((m) => m.seq > Number(after)) : mock.messages;
      const last = mock.messages.at(-1)?.seq ?? 0;
      return route.fulfill({ json: { items, nextAfter: last, hasMore: false, removedSince: [], serverTime: new Date().toISOString() } });
    }
    if (p === `${chat}/messages` && method === "POST") {
      const body = request.postDataJSON() as { body: string; clientId: string };
      mock.sent.push(body);
      const created: EventChatMessage = {
        messageId: `m${mock.messages.length + 1}`,
        seq: mock.messages.length + 1,
        body: body.body,
        sentAt: new Date().toISOString(),
        sender: { chatMemberId: "me", displayName: "Sam K.", isHost: Boolean(mock.me.isHost) },
        fromYou: true,
      };
      mock.messages = [...mock.messages, created];
      return route.fulfill({ status: 201, json: created });
    }
    if (p === `${chat}/read`) return route.fulfill({ status: 204 });
    const hide = p.match(/\/chat\/messages\/([^/]+)\/hide$/);
    if (hide && method === "POST") {
      mock.hides.push(hide[1]);
      const found = mock.messages.find((m) => m.messageId === hide[1]);
      return route.fulfill({ json: { ...found, hidden: true } });
    }
    if (p === "/api/reports" && method === "POST") {
      mock.reports.push(request.postDataJSON());
      return route.fulfill({ status: 201, json: { reportId: "r1", createdAt: new Date().toISOString() } });
    }
    if (p === "/api/profiles/me") return route.fulfill({ json: { displayName: "Sam K.", suspended: false, createdAt: "", updatedAt: "" } });
    if (p === "/api/me/tickets") return route.fulfill({ json: tickets() });
    if (p === "/api/conversations") return route.fulfill({ json: { items: [] } });
    if (p === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (p === "/api/me") return route.fulfill({ json: { upcomingCount: 1 } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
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

async function noSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

const chatUrl = `/messages/events/${EVENT_ID}?event=neon-static`;

test.describe("event chat at 390×844", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a ticket holder joins with the rules, sends, and reports a message", async ({ page }) => {
    const mock: ChatMock = {
      me: { member: false, canJoin: true, canPost: false, chatMemberId: undefined },
      messages: history(),
      sent: [],
      reports: [],
      hides: [],
      joins: 0,
    };
    await signedIn(page);
    await mockApi(page, mock);
    await page.goto(chatUrl);

    // Opening the chat as a non-member opens the join sheet: who they'll show as, the rules, the dates.
    const join = page.getByRole("dialog", { name: "Join the chat" });
    await expect(join).toBeVisible({ timeout: 30_000 });
    await expect(join.getByText("Sam K.")).toBeVisible();
    await expect(join.getByRole("list", { name: "Community rules" }).getByRole("listitem")).not.toHaveCount(0);
    await expect(join.getByText(/Chat is read-only from .+ and deleted on .+\./)).toBeVisible();
    await expect(join.getByRole("heading", { name: "Join the chat" })).toBeFocused();
    await shot(page, "join-390");
    await axe(page, "dialog[open]");

    await join.getByRole("button", { name: "Join chat" }).click();
    await expect(join).toBeHidden();
    expect(mock.joins).toBe(1);
    await expect(page.getByRole("heading", { level: 1, name: "Neon Static" })).toBeFocused();
    await expect(page.getByRole("status").filter({ hasText: "You’ve joined the chat." })).toHaveCount(1);
    const list = page.getByRole("list", { name: "Messages in the Neon Static chat" });
    await expect(list.getByText("Doors at 8.", { exact: false })).toBeVisible();
    // The host is marked by the dots and the word, and said so.
    await expect(list.locator("[data-message-id='m1']")).toContainText("Here & Now, host:");

    // Send: optimistic, the box clears and keeps focus.
    const box = page.getByRole("textbox", { name: "Message the Neon Static chat" });
    await box.fill("Tram 19 is quicker than driving");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(box).toHaveValue("");
    await expect(box).toBeFocused();
    await expect(list.getByText("Tram 19 is quicker than driving")).toBeVisible();
    // The message shows before its request lands (optimistic): wait for the request itself.
    await expect.poll(() => mock.sent.length).toBe(1);
    expect(mock.sent[0]).toMatchObject({ body: "Tram 19 is quicker than driving", clientId: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    await noSidewaysScroll(page);
    await shot(page, "chat-390");
    await axe(page, "main");

    // Report Mia's message: More (a bottom sheet below 640), Report message, a reason, Send report.
    await list.locator("[data-message-id='m3']").getByRole("button", { name: "More actions for Mia T.’s message" }).click();
    // Below 640 the menu is a sheet: titled with whose message and its first line, with a visible Cancel.
    const sheet = page.getByRole("dialog", { name: "Mia T." });
    const menu = sheet.getByRole("menu", { name: "Message options" });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole("menuitem")).toHaveText(["Copy text", "Report message", "Block Mia T."]);
    await expect(sheet.getByRole("button", { name: "Cancel" })).toBeVisible();
    // Once it has slid up (200 ms).
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    await shot(page, "menu-390");
    await axe(page, "dialog[open]");
    await menu.getByRole("menuitem", { name: "Report message" }).click();
    const report = page.getByRole("dialog", { name: "Report message" });
    await expect(report).toBeVisible();
    await report.getByRole("button", { name: "Send report" }).click();
    await expect(report.getByText("Choose a reason.")).toBeVisible();
    await report.getByLabel("Spam or a scam").check();
    await report.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByRole("dialog", { name: "Thanks for reporting it" })).toBeVisible();
    expect(mock.reports).toEqual([{ chatMessageId: "m3", reason: "spam" }]);
    await shot(page, "reported-390");
    await page.getByRole("button", { name: "Done" }).click();
    await expect(list.locator("[data-message-id='m3']").getByRole("button", { name: "More actions for Mia T.’s message" })).toBeFocused();
  });
});

test.describe("event chat at 1440×1000", () => {
  test.use({ viewport: { width: 1440, height: 1000 } });

  test("the host hides a message; the inbox lists the chat; the rail is beside the messages", async ({ page }) => {
    const mock: ChatMock = {
      me: { member: true, isHost: true, canPost: true, chatMemberId: "host" },
      messages: [...history().map((m) => (m.sender.isHost ? { ...m, fromYou: true } : m))],
      sent: [],
      reports: [],
      hides: [],
      joins: 0,
    };
    await signedIn(page);
    await mockApi(page, mock);
    await page.goto(chatUrl);

    const list = page.getByRole("list", { name: "Messages in the Neon Static chat" });
    await expect(list.getByText("Anyone coming from Coburg?")).toBeVisible({ timeout: 30_000 });
    // With the account sidebar open the panel is too narrow for the rail; folded away, the rail is beside the messages.
    const rail = page.getByRole("complementary", { name: "About this event" });
    await expect(rail).toBeHidden();
    await page.getByRole("button", { name: "Account sidebar" }).click();
    await expect(rail).toBeVisible();
    await expect(rail.getByRole("heading", { name: "Neon Static" })).toBeVisible();
    await expect(page.getByRole("list", { name: "Event chats" }).getByRole("link", { name: /Neon Static/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByText(/^128 members · /)).toBeVisible();
    await shot(page, "chat-1440");
    await axe(page, "main");

    // Jordan's message: More (a menu from 640), Hide message: at once, no confirm.
    const jordan = list.locator("[data-message-id='m4']");
    await jordan.hover();
    await jordan.getByRole("button", { name: "More actions for Jordan L.’s message" }).click();
    const menu = page.getByRole("menu", { name: "Message options" });
    // The host moderates: Hide and Time out, no Block.
    await expect(menu.getByRole("menuitem")).toHaveText(["Copy text", "Hide message", "Time out Jordan L.", "Report message"]);
    await menu.getByRole("menuitem", { name: "Hide message" }).click();
    await expect(jordan.getByText("Hidden by you.")).toBeVisible();
    await expect(jordan.getByRole("button", { name: /Unhide/ })).toBeVisible();
    expect(mock.hides).toEqual(["m4"]);
    await expect(page.getByRole("status").filter({ hasText: "Message hidden." })).toHaveCount(1);
    await shot(page, "host-hidden-1440");

    // Chat options: the host's settings, the rules, Leave.
    await page.getByRole("button", { name: "More chat options" }).click();
    await expect(page.getByRole("menu", { name: "Chat options" }).getByRole("menuitem")).toHaveText([
      "Chat settings",
      "Community rules",
      "Leave chat",
    ]);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("button", { name: "More chat options" })).toBeFocused();
  });
});
