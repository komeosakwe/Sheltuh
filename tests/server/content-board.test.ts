import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentBoard } from "@/lib/content-board";
import {
  createContentCampaign,
  createContentItem,
  deleteContentCampaign,
  deleteContentItem,
  getContentBoard,
  listContentTrackingLinks,
  searchContentEvents,
  updateContentCampaign,
  updateContentItem,
} from "@/lib/server/handlers/content-board";
import { adminAddSalesPeople } from "@/lib/server/handlers/sales";
import { createTrackingLink } from "@/lib/server/handlers/tracking-links";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, draftEvent, insertOrder, publishedEvent } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The content board's API (docs/architecture-content-board.md): admins and the sales role, behind NEXT_PUBLIC_CONTENT_BOARD. */

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };
let sales: { token: string; userId: string };
let member: { token: string; userId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});
beforeEach(async () => {
  vi.stubEnv("NEXT_PUBLIC_CONTENT_BOARD", "1");
  await reset();
  api = new TestApi(api.db);
  admin = await api.signUp({ admin: true, email: "alex.kim@sheltuh.test" });
  sales = await api.signUp({ sales: true, email: "dana.lee@sheltuh.test" });
  member = await api.signUp({ email: "member@example.com" });
});

const post = { title: "Night market teaser", kind: "reel", channel: "instagram" };
const newItem = (token: string, body: Record<string, unknown> = post) => api.call(createContentItem, { token, body });
const board = async (token = admin.token) => (await api.call(getContentBoard, { token })).body as ContentBoard;
const patch = (itemId: string, body: Record<string, unknown>, token = admin.token) =>
  api.call(updateContentItem, { token, method: "PATCH", params: { itemId }, body });

describe("who can use it", () => {
  it("an admin and the sales role can; a member gets 404 and nobody signed in 401", async () => {
    expect((await api.call(getContentBoard, { token: admin.token })).status).toBe(200);
    expect((await api.call(getContentBoard, { token: sales.token })).status).toBe(200);
    expect((await api.call(getContentBoard, { token: member.token })).status).toBe(404);
    expect((await api.call(getContentBoard, {})).status).toBe(401);
    expect((await newItem(member.token)).status).toBe(404);
    expect((await newItem("")).status).toBe(401);
  });

  it("every route answers 404 to everyone, admins included, while the flag is off", async () => {
    const made = await newItem(admin.token);
    vi.stubEnv("NEXT_PUBLIC_CONTENT_BOARD", "");
    const itemId = made.body.id as string;
    const calls = [
      api.call(getContentBoard, { token: admin.token }),
      api.call(getContentBoard, {}),
      api.call(searchContentEvents, { token: admin.token }),
      newItem(admin.token),
      patch(itemId, { version: 1, stage: "script" }),
      api.call(deleteContentItem, { token: sales.token, method: "DELETE", params: { itemId } }),
      api.call(createContentCampaign, { token: admin.token, body: { name: "Summer" } }),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(404);
    vi.stubEnv("NEXT_PUBLIC_CONTENT_BOARD", "true");
    expect((await api.call(getContentBoard, { token: admin.token })).status).toBe(404);
  });

  it("answers private, no-store", async () => {
    const organiser = await approvedOrganiser(api, admin);
    const event = await publishedEvent(api, organiser, admin);
    for (const res of [
      await api.call(getContentBoard, { token: sales.token }),
      await api.call(searchContentEvents, { token: sales.token, query: { q: "x" } }),
      await api.call(listContentTrackingLinks, { token: admin.token, params: { eventId: event.eventId } }),
    ]) {
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
  });
});

describe("items", () => {
  it("creates an idea by default, recording who made it, and lists it on the board with the team", async () => {
    const res = await newItem(sales.token, { ...post, ownerId: admin.userId });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ title: post.title, stage: "idea", kind: "reel", channel: "instagram", version: 1, createdBy: sales.userId, ownerId: admin.userId, results: null });
    const loaded = await board(admin.token);
    expect(loaded.items.map((item) => item.id)).toEqual([res.body.id]);
    expect(loaded.team.map((person) => person.id).sort()).toEqual([admin.userId, sales.userId].sort());
    expect(loaded.me).toBe(admin.userId);
  });

  it("validates each field", async () => {
    const res = await newItem(admin.token, {
      title: " ",
      kind: "tweet",
      channel: "myspace",
      stage: "done",
      eventId: "not-an-id",
      campaignUrl: "https://elsewhere.example/?utm_source=x&utm_medium=y&utm_campaign=z",
      postedUrl: "javascript:alert(1)",
      ownerId: member.userId,
      script: "x".repeat(10_001),
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors).sort()).toEqual(["campaignUrl", "channel", "eventId", "kind", "ownerId", "postedUrl", "script", "stage", "title"].sort());
    const notTeam = await newItem(admin.token, { ...post, ownerId: member.userId });
    expect(notTeam.body.fieldErrors).toEqual({ ownerId: "Choose an admin or someone in sales." });
  });

  it("takes a campaign link only on the site's own address, with source, medium and campaign in analytics' shape", async () => {
    const good = `${SITE_URL}/events/night-market?utm_source=instagram&utm_medium=post&utm_campaign=summer&utm_content=teaser`;
    expect((await newItem(admin.token, { ...post, campaignUrl: good })).status).toBe(201);
    for (const bad of [
      `${SITE_URL}/?utm_source=instagram&utm_medium=post`,
      `${SITE_URL}/?utm_source=Instagram&utm_medium=post&utm_campaign=summer`,
      `${SITE_URL}/?utm_source=instagram&utm_medium=post&utm_campaign=summer&email=a@b.c`,
      `${SITE_URL}/?utm_source=instagram&utm_medium=post&utm_campaign=summer#x`,
    ]) {
      expect((await newItem(admin.token, { ...post, campaignUrl: bad })).body.fieldErrors).toHaveProperty("campaignUrl");
    }
  });

  it("needs a time to be scheduled, and stores it in UTC", async () => {
    const made = await newItem(admin.token, { ...post, stage: "scheduled" });
    expect(made.body.fieldErrors).toEqual({ scheduledAt: "Choose when it goes out." });
    const ok = await newItem(admin.token, { ...post, stage: "scheduled", scheduledAt: "2027-02-05T18:30:00+11:00" });
    expect(ok.body.scheduledAt).toBe("2027-02-05T07:30:00.000Z");
  });

  it("moves through the stages, bumping the version and recording who changed it; an old version is 409 with the item as it is", async () => {
    const { body: item } = await newItem(admin.token);
    const moved = await patch(item.id, { version: 1, stage: "script" }, sales.token);
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ stage: "script", version: 2, updatedBy: sales.userId, createdBy: admin.userId, title: post.title });
    const stale = await patch(item.id, { version: 1, stage: "ready" });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "item_changed", item: { stage: "script", version: 2 } });
    // Scheduling without a time is refused; with one it goes.
    expect((await patch(item.id, { version: 2, stage: "scheduled" })).body.fieldErrors).toEqual({ scheduledAt: "Choose when it goes out." });
    const scheduled = await patch(item.id, { version: 2, stage: "scheduled", scheduledAt: "2027-03-01T00:00:00Z" });
    expect(scheduled.body).toMatchObject({ stage: "scheduled", version: 3 });
    const posted = await patch(item.id, { version: 3, stage: "posted", postedUrl: "https://www.instagram.com/reel/abc/" });
    expect(posted.body).toMatchObject({ stage: "posted", postedUrl: "https://www.instagram.com/reel/abc/" });
  });

  it("needs the version, and 404s an item that's gone or an id that isn't one", async () => {
    const { body: item } = await newItem(admin.token);
    expect((await patch(item.id, { stage: "script" })).status).toBe(400);
    expect((await api.call(deleteContentItem, { token: sales.token, method: "DELETE", params: { itemId: item.id } })).status).toBe(204);
    expect((await patch(item.id, { version: 1, stage: "script" })).status).toBe(404);
    expect((await api.call(deleteContentItem, { token: admin.token, method: "DELETE", params: { itemId: item.id } })).status).toBe(404);
    expect((await patch("nope", { version: 1 })).status).toBe(404);
  });
});

describe("events, tracking links and results", () => {
  async function eventWithLink() {
    const organiser = await approvedOrganiser(api, admin);
    const event = await publishedEvent(api, organiser, admin, { title: "Night Market" });
    const link = await api.call(createTrackingLink, { token: organiser.token, params: { eventId: event.eventId }, body: { label: "Instagram reel" } });
    return { organiser, event, link: link.body as { linkId: string; code: string } };
  }

  it("searches published events by title, for both roles", async () => {
    const { event } = await eventWithLink();
    const found = await api.call(searchContentEvents, { token: sales.token, query: { q: "night" } });
    expect(found.body.events).toEqual([expect.objectContaining({ id: event.eventId, title: "Night Market" })]);
    expect((await api.call(searchContentEvents, { token: sales.token, query: { q: "zzz" } })).body.events).toEqual([]);
    expect((await api.call(searchContentEvents, { token: member.token, query: { q: "night" } })).status).toBe(404);
  });

  /** Links the event's organiser to someone in the sales tracker, as an admin does (sales_people.organiser_id). */
  async function linkInSales(organiserId: string) {
    const added = await api.call(adminAddSalesPeople, { token: admin.token, method: "POST", body: { people: [{ track: "host", org: "Night Market" }] } });
    await api.db.query(`update private.sales_people set organiser_id = $2 where id = $1`, [added.body.people[0].id, organiserId]);
  }

  it("lists the event's tracking links, and shows an item's views and tickets sold through its link", async () => {
    const { event, link } = await eventWithLink();
    const links = await api.call(listContentTrackingLinks, { token: admin.token, params: { eventId: event.eventId } });
    expect(links.body.links).toEqual([{ id: link.linkId, label: "Instagram reel" }]);

    const { body: item } = await newItem(admin.token, { ...post, eventId: event.eventId, trackingLinkId: link.linkId });
    expect(item.results).toEqual({ label: "Instagram reel", views: 0, ticketsSold: 0 });

    await api.db.query(
      `insert into public.event_view_counts (event_id, day, source, link_code, views) values ($1, current_date, 'tracking', $2, 7)`,
      [event.eventId, link.code],
    );
    const paid = await insertOrder(api, event, "buyer@example.com");
    await api.db.query(`update public.orders set tracking_code = $2, line_items = '[{"quantity": 3}]'::jsonb where id = $1`, [paid, link.code]);
    const other = await insertOrder(api, event, "other@example.com");
    await api.db.query(`update public.orders set line_items = '[{"quantity": 5}]'::jsonb where id = $1`, [other]);

    const [shown] = (await board(admin.token)).items;
    expect(shown.results).toEqual({ label: "Instagram reel", views: 7, ticketsSold: 3 });
    expect((await board()).events).toEqual([expect.objectContaining({ id: event.eventId, title: "Night Market" })]);
  });

  it("refuses another event's link, or a link with no event, and drops the link when the event changes", async () => {
    const first = await eventWithLink();
    const second = await eventWithLink();
    const wrong = await newItem(admin.token, { ...post, eventId: second.event.eventId, trackingLinkId: first.link.linkId });
    expect(wrong.body.fieldErrors).toEqual({ trackingLinkId: "Choose one of this event’s tracking links." });
    expect((await newItem(admin.token, { ...post, trackingLinkId: first.link.linkId })).body.fieldErrors).toEqual({ trackingLinkId: "Choose the event first." });
    const { body: item } = await newItem(admin.token, { ...post, eventId: first.event.eventId, trackingLinkId: first.link.linkId });
    const moved = await patch(item.id, { version: 1, eventId: second.event.eventId });
    expect(moved.body).toMatchObject({ eventId: second.event.eventId, trackingLinkId: null, results: null });
  });

  it("shows the sales role an event's links and results only once its organiser is linked to someone in sales", async () => {
    const { organiser, event, link } = await eventWithLink();
    const { body: item } = await newItem(admin.token, { ...post, eventId: event.eventId, trackingLinkId: link.linkId });
    const params = { eventId: event.eventId };

    // Not linked: no results, no links, and it can't pick one.
    expect((await board(sales.token)).items[0]).toMatchObject({ id: item.id, trackingLinkId: link.linkId, results: null });
    expect((await api.call(listContentTrackingLinks, { token: sales.token, params })).status).toBe(404);
    const picked = await newItem(sales.token, { ...post, eventId: event.eventId, trackingLinkId: link.linkId });
    expect(picked.body.fieldErrors).toEqual({ trackingLinkId: "Choose one of this event’s tracking links." });
    // Its other saves keep the admin's link, and say nothing of the results.
    const edited = await patch(item.id, { version: 1, notes: "Sales note" }, sales.token);
    expect(edited.body).toMatchObject({ notes: "Sales note", trackingLinkId: link.linkId, results: null });
    const stale = await patch(item.id, { version: 1, notes: "Again" }, sales.token);
    expect(stale.body.item.results).toBeNull();
    // An admin sees them whatever.
    expect((await board(admin.token)).items[0].results).toEqual({ label: "Instagram reel", views: 0, ticketsSold: 0 });

    await linkInSales(organiser.organiserId);
    expect((await board(sales.token)).items[0].results).toEqual({ label: "Instagram reel", views: 0, ticketsSold: 0 });
    expect((await api.call(listContentTrackingLinks, { token: sales.token, params })).body.links).toEqual([{ id: link.linkId, label: "Instagram reel" }]);
    expect((await newItem(sales.token, { ...post, eventId: event.eventId, trackingLinkId: link.linkId })).status).toBe(201);
  });

  it("links only a published event, lists no links for one that isn't, and keeps an item's event once it's unpublished", async () => {
    const organiser = await approvedOrganiser(api, admin);
    const draft = await draftEvent(api, organiser);
    expect((await newItem(admin.token, { ...post, eventId: draft.eventId })).body.fieldErrors).toEqual({ eventId: "Choose a published event." });
    expect((await api.call(listContentTrackingLinks, { token: admin.token, params: { eventId: draft.eventId } })).status).toBe(404);
    const campaign = await api.call(createContentCampaign, { token: admin.token, body: { name: "X", eventIds: [draft.eventId] } });
    expect(campaign.body.fieldErrors).toEqual({ eventIds: "Choose published events." });

    const { event, link } = await eventWithLink();
    const { body: item } = await newItem(admin.token, { ...post, eventId: event.eventId, trackingLinkId: link.linkId });
    const { body: made } = await api.call(createContentCampaign, { token: admin.token, body: { name: "Y", eventIds: [event.eventId] } });
    await api.db.query(`update public.events set status = 'draft' where id = $1`, [event.eventId]);
    const renamed = await patch(item.id, { version: 1, title: "Renamed" });
    expect(renamed.body).toMatchObject({ title: "Renamed", eventId: event.eventId, trackingLinkId: link.linkId });
    const kept = await api.call(updateContentCampaign, { token: admin.token, method: "PATCH", params: { campaignId: made.id }, body: { version: 1, name: "Y2", eventIds: [event.eventId] } });
    expect(kept.body).toMatchObject({ name: "Y2", eventIds: [event.eventId] });
  });

  it("keeps an item when its event is deleted, without its event or tracking link", async () => {
    const { event, link } = await eventWithLink();
    const { body: item } = await newItem(admin.token, { ...post, eventId: event.eventId, trackingLinkId: link.linkId });
    await api.db.query(`delete from public.event_view_counts where event_id = $1`, [event.eventId]);
    await api.db.query(`delete from public.ticket_types where event_id = $1`, [event.eventId]);
    await api.db.query(`delete from public.events where id = $1`, [event.eventId]);
    const [after] = (await board()).items;
    expect(after).toMatchObject({ id: item.id, eventId: null, trackingLinkId: null, results: null });
  });
});

describe("links and owners", () => {
  it("stores links as parsed, and refuses backslashes and campaign links to other pages", async () => {
    const made = await newItem(admin.token, {
      ...post,
      campaignUrl: `${SITE_URL.toUpperCase().replace("HTTPS", "https")}/?utm_source=instagram&utm_medium=post&utm_campaign=summer`,
      postedUrl: "https://WWW.Instagram.com/p/abc",
    });
    expect(made.body).toMatchObject({ campaignUrl: `${SITE_URL}/?utm_source=instagram&utm_medium=post&utm_campaign=summer`, postedUrl: "https://www.instagram.com/p/abc" });
    for (const campaignUrl of [`${SITE_URL}/map?utm_source=a&utm_medium=b&utm_campaign=c`, `${SITE_URL}/events/x\\y?utm_source=a&utm_medium=b&utm_campaign=c`]) {
      expect((await newItem(admin.token, { ...post, campaignUrl })).body.fieldErrors).toHaveProperty("campaignUrl");
    }
    expect((await newItem(admin.token, { ...post, postedUrl: "https://example.com\\@evil.test/" })).body.fieldErrors).toHaveProperty("postedUrl");
  });

  it("checks the owner only when it changes", async () => {
    const departing = await api.signUp({ sales: true });
    const { body: item } = await newItem(admin.token, { ...post, ownerId: departing.userId });
    await api.db.query(`update auth.users set raw_app_meta_data = '{}'::jsonb where id = $1`, [departing.userId]);
    expect((await patch(item.id, { version: 1, stage: "script" })).body).toMatchObject({ stage: "script", ownerId: departing.userId });
    expect((await patch(item.id, { version: 2, ownerId: member.userId })).body.fieldErrors).toEqual({ ownerId: "Choose an admin or someone in sales." });
  });
});

describe("campaigns", () => {
  it("saves a campaign with its events in one go, changes it with its version, and deleting it leaves its items in none", async () => {
    const organiser = await approvedOrganiser(api, admin);
    const event = await publishedEvent(api, organiser, admin);
    const made = await api.call(createContentCampaign, {
      token: sales.token,
      body: { name: "Summer launch", goal: "Sell out the market", startsOn: "2027-01-10", endsOn: "2027-02-10", eventIds: [event.eventId] },
    });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ name: "Summer launch", startsOn: "2027-01-10", endsOn: "2027-02-10", eventIds: [event.eventId], version: 1, createdBy: sales.userId });
    const campaignId = made.body.id as string;

    const { body: item } = await newItem(admin.token, { ...post, campaignId });
    expect(item.campaignId).toBe(campaignId);

    const changed = await api.call(updateContentCampaign, {
      token: admin.token,
      method: "PATCH",
      params: { campaignId },
      body: { version: 1, name: "Summer", goal: "", eventIds: [] },
    });
    expect(changed.body).toMatchObject({ name: "Summer", eventIds: [], startsOn: null, version: 2, updatedBy: admin.userId });
    const stale = await api.call(updateContentCampaign, { token: admin.token, method: "PATCH", params: { campaignId }, body: { version: 1, name: "Old" } });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "campaign_changed", campaign: { name: "Summer", version: 2 } });

    expect((await api.call(deleteContentCampaign, { token: sales.token, method: "DELETE", params: { campaignId } })).status).toBe(204);
    const after = await board();
    expect(after.campaigns).toEqual([]);
    expect(after.items[0].campaignId).toBeNull();
  });

  it("validates a campaign", async () => {
    const res = await api.call(createContentCampaign, {
      token: admin.token,
      body: { name: "", startsOn: "2027-02-30", endsOn: "2027-01-01", eventIds: ["6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f"] },
    });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fieldErrors).sort()).toEqual(["eventIds", "name", "startsOn"]);
    const backwards = await api.call(createContentCampaign, { token: admin.token, body: { name: "X", startsOn: "2027-02-01", endsOn: "2027-01-01" } });
    expect(backwards.body.fieldErrors).toEqual({ endsOn: "End on or after the start." });
    expect((await api.call(createContentCampaign, { token: admin.token, body: { ...post, campaignId: "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f" } })).status).toBe(400);
    expect((await newItem(admin.token, { ...post, campaignId: "6f1c2d3e-4b5a-4c6d-8e7f-9a0b1c2d3e4f" })).body.fieldErrors).toEqual({ campaignId: "That campaign isn’t there any more." });
  });
});
