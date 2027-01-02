// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ContentBoard from "@/components/admin/content/ContentBoard";
import { ApiError } from "@/lib/api/client";
import type { ContentBoard as Board, ContentItem } from "@/lib/content-board";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { stubBrowser } from "./test-utils/sales-page";

/** The content board's page (docs/architecture-content-board.md): Board, Calendar, List and the item sheet, over a mocked API. */

const api = vi.hoisted(() => ({
  getContentBoard: vi.fn(),
  searchContentEvents: vi.fn(),
  getContentTrackingLinks: vi.fn(),
  createContentItem: vi.fn(),
  updateContentItem: vi.fn(),
  deleteContentItem: vi.fn(),
  createContentCampaign: vi.fn(),
  updateContentCampaign: vi.fn(),
  deleteContentCampaign: vi.fn(),
}));
vi.mock("@/lib/api/content-board", async (original) => ({ ...api, isContentChanged: (await original<typeof import("@/lib/api/content-board")>()).isContentChanged }));
vi.mock("next/navigation", async () => (await import("./test-utils/sales-navigation")).fakeNavigation);
vi.mock("next/link", async () => (await import("./test-utils/sales-navigation")).fakeLink);

const NOW = new Date("2027-01-15T01:00:00Z");
const ME = "11111111-1111-4111-8111-111111111111";
const DHRUV = "22222222-2222-4222-8222-222222222222";
const EVENT = { id: "33333333-3333-4333-8333-333333333333", title: "Night Market", slug: "night-market", startsAt: "2027-02-06T08:00:00.000Z" };
const CAMPAIGN = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "Summer launch",
  goal: "Sell out the market",
  startsOn: "2027-01-10",
  endsOn: "2027-02-06",
  eventIds: [EVENT.id],
  version: 1,
  createdBy: ME,
  updatedBy: ME,
  createdAt: "2027-01-02T00:00:00.000Z",
  updatedAt: "2027-01-02T00:00:00.000Z",
};

let n = 0;
function item(title: string, extra: Partial<ContentItem> = {}): ContentItem {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    title,
    kind: "post",
    channel: "instagram",
    stage: "idea",
    eventId: null,
    campaignId: null,
    campaignUrl: "",
    trackingLinkId: null,
    script: "",
    scheduledAt: null,
    postedUrl: "",
    ownerId: null,
    notes: "",
    version: 1,
    createdBy: ME,
    updatedBy: ME,
    createdAt: "2027-01-03T00:00:00.000Z",
    updatedAt: "2027-01-03T00:00:00.000Z",
    results: null,
    ...extra,
  };
}

const IDEA = item("Behind the scenes");
const SCRIPT = item("Lineup reveal", { stage: "script", kind: "reel", channel: "tiktok", ownerId: DHRUV, campaignId: CAMPAIGN.id, script: "Meet the **stallholders**" });
const SCHEDULED = item("Early bird", {
  stage: "scheduled",
  scheduledAt: "2027-01-20T08:30:00.000Z",
  eventId: EVENT.id,
  campaignId: CAMPAIGN.id,
  trackingLinkId: "55555555-5555-4555-8555-555555555555",
  results: { label: "Instagram reel", views: 120, ticketsSold: 9 },
});
const POSTED = item("Newsletter", { stage: "posted", kind: "email", channel: "email", scheduledAt: "2027-01-12T22:00:00.000Z", postedUrl: "https://sheltuh.substack.com/p/1" });

function boardOf(items: ContentItem[]): Board {
  return { me: ME, team: [{ id: ME, name: "Alex" }, { id: DHRUV, name: "Dhruv" }], items, campaigns: [CAMPAIGN], events: [EVENT] };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  for (const mock of Object.values(api)) mock.mockReset();
  api.getContentBoard.mockResolvedValue(boardOf([IDEA, SCRIPT, SCHEDULED, POSTED]));
  api.getContentTrackingLinks.mockResolvedValue({ links: [{ id: "55555555-5555-4555-8555-555555555555", label: "Instagram reel" }] });
  api.searchContentEvents.mockResolvedValue({ events: [] });
  window.history.replaceState(null, "", "/admin/content");
  stubBrowser();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function show(view?: string) {
  window.history.replaceState(null, "", view ? `/admin/content?view=${view}` : "/admin/content");
  render(
    <FakeAuthProvider value={fakeAuthValue({ userId: ME, isAdmin: true })}>
      <ContentBoard />
    </FakeAuthProvider>,
  );
  await screen.findByRole("heading", { name: /Idea|January 2027|Content/ });
  await waitFor(() => expect(api.getContentBoard).toHaveBeenCalled());
  await act(async () => {});
}

const column = (stage: string) => document.querySelector<HTMLElement>(`[data-content-column="${stage}"]`)!;

describe("the Board", () => {
  it("shows a column for each stage with its items, their times, events and results", async () => {
    await show();
    expect(screen.getByRole("navigation", { name: "Content views" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Board" })).toHaveAttribute("aria-current", "page");
    for (const [stage, title] of [["idea", "Behind the scenes"], ["script", "Lineup reveal"], ["scheduled", "Early bird"], ["posted", "Newsletter"]]) {
      expect(within(column(stage)).getByRole("button", { name: title })).toBeInTheDocument();
    }
    expect(within(column("ready")).queryAllByRole("listitem")).toHaveLength(0);
    const card = within(column("scheduled"));
    expect(card.getByText("Wed 20 Jan, 7:30 pm")).toBeInTheDocument();
    expect(card.getByText("Night Market")).toBeInTheDocument();
    expect(card.getByText("120 views · 9 tickets sold")).toBeInTheDocument();
    // An email by email is just "Email".
    expect(within(column("posted")).getByText("Email")).toBeInTheDocument();
  });

  it("moves an item on with its button, saying so, and back with the other", async () => {
    api.updateContentItem.mockImplementation(async (id: string, version: number, fields: Partial<ContentItem>) => ({ ...IDEA, ...fields, version: version + 1 }));
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Move Behind the scenes on to Script" }));
    expect(api.updateContentItem).toHaveBeenCalledWith(IDEA.id, 1, { stage: "script" }, expect.any(Function));
    await waitFor(() => expect(within(column("script")).getByRole("button", { name: "Behind the scenes" })).toBeInTheDocument());
    expect(screen.getByRole("status")).toHaveTextContent("Moved “Behind the scenes” to Script.");
    fireEvent.click(screen.getByRole("button", { name: "Move Behind the scenes back to Idea" }));
    expect(api.updateContentItem).toHaveBeenLastCalledWith(IDEA.id, 2, { stage: "idea" }, expect.any(Function));
  });

  it("moves with Shift and an arrow on a card, and goes between cards with the arrows", async () => {
    api.updateContentItem.mockImplementation(async (id: string, version: number, fields: Partial<ContentItem>) => ({ ...SCRIPT, ...fields, version: version + 1 }));
    await show();
    const title = within(column("script")).getByRole("button", { name: "Lineup reveal" });
    title.focus();
    fireEvent.keyDown(title, { key: "ArrowLeft" });
    expect(within(column("idea")).getByRole("button", { name: "Behind the scenes" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(title).toHaveFocus();
    fireEvent.keyDown(title, { key: "ArrowRight", shiftKey: true });
    expect(api.updateContentItem).toHaveBeenCalledWith(SCRIPT.id, 1, { stage: "ready" }, expect.any(Function));
    await waitFor(() => expect(within(column("ready")).getByRole("button", { name: "Lineup reveal" })).toBeInTheDocument());
  });

  it("puts a move back and says why when someone else changed the item first", async () => {
    api.updateContentItem.mockRejectedValue(new ApiError(409, "Someone else changed this.", undefined, { code: "item_changed", item: { ...IDEA, title: "Behind the scenes", version: 2, stage: "ready" } }));
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Move Behind the scenes on to Script" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Someone else changed “Behind the scenes”, so it wasn’t moved.");
    expect(within(column("ready")).getByRole("button", { name: "Behind the scenes" })).toBeInTheDocument();
  });

  it("opens the sheet to choose a time when an item without one is moved to Scheduled", async () => {
    const ready = item("Poster drop", { stage: "ready" });
    api.getContentBoard.mockResolvedValue(boardOf([ready]));
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Move Poster drop on to Scheduled" }));
    expect(api.updateContentItem).not.toHaveBeenCalled();
    const sheet = await screen.findByRole("dialog", { name: "Edit item" });
    expect(within(sheet).getByRole("combobox", { name: "Stage" })).toHaveValue("scheduled");
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    expect(within(sheet).getByText("Choose when it goes out.")).toBeInTheDocument();
  });
});

describe("the Calendar", () => {
  it("shows scheduled and posted items on their Melbourne day, a month or a week at a time", async () => {
    await show("calendar");
    expect(screen.getByRole("heading", { name: /January 2027/ })).toBeInTheDocument();
    // 8:30 UTC on the 20th is 7:30 pm in Melbourne; 22:00 UTC on the 12th is 9 am on the 13th.
    const day20 = document.querySelector<HTMLElement>('[data-content-day="2027-01-20"]')!;
    expect(within(day20).getByRole("button", { name: /Early bird/ })).toBeInTheDocument();
    const day13 = document.querySelector<HTMLElement>('[data-content-day="2027-01-13"]')!;
    expect(within(day13).getByRole("button", { name: /Newsletter/ })).toHaveTextContent("9:00 am · Posted");
    // Ideas and scripts aren't on it.
    expect(document.querySelector(`[data-content-entry="${IDEA.id}"]`)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(screen.getByRole("heading", { name: /11 Jan to 17 Jan/ })).toBeInTheDocument();
    expect(document.querySelector(`[data-content-entry="${POSTED.id}"]`)).not.toBeNull();
    expect(document.querySelector(`[data-content-entry="${SCHEDULED.id}"]`)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Next week" }));
    expect(screen.getByRole("heading", { name: /18 Jan to 24 Jan/ })).toBeInTheDocument();
    expect(document.querySelector(`[data-content-entry="${SCHEDULED.id}"]`)).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Month" }));
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(screen.getByRole("heading", { name: /February 2027/ })).toBeInTheDocument();
  });

  it("adds an item on a day, scheduled at 10 am", async () => {
    await show("calendar");
    fireEvent.click(screen.getByRole("button", { name: "Add an item on Friday 22 January" }));
    const sheet = await screen.findByRole("dialog", { name: "New item" });
    expect(within(sheet).getByLabelText("Date")).toHaveValue("2027-01-22");
    expect(within(sheet).getByLabelText("Time")).toHaveValue("10:00");
    // The day in words, whatever order the browser's date field shows.
    expect(within(sheet).getByText("Friday 22 January 2027, 10:00 am, Melbourne time.")).toBeInTheDocument();
    expect(within(sheet).getByRole("combobox", { name: "Stage" })).toHaveValue("scheduled");
  });
});

describe("the List", () => {
  it("lists every item, scheduled first, and filters by channel, stage, campaign, owner and event", async () => {
    await show("list");
    const rows = () => [...document.querySelectorAll<HTMLElement>("[data-content-table] [data-content-row]")].map((row) => row.dataset.contentRow);
    expect(rows()).toEqual([POSTED.id, SCHEDULED.id, IDEA.id, SCRIPT.id]);

    fireEvent.change(screen.getByRole("combobox", { name: "Channel" }), { target: { value: "tiktok" } });
    expect(rows()).toEqual([SCRIPT.id]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Campaign" }), { target: { value: CAMPAIGN.id } });
    expect(rows().sort()).toEqual([SCRIPT.id, SCHEDULED.id].sort());
    fireEvent.change(screen.getByRole("combobox", { name: "Owner" }), { target: { value: DHRUV } });
    expect(rows()).toEqual([SCRIPT.id]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Event" }), { target: { value: EVENT.id } });
    expect(rows()).toEqual([SCHEDULED.id]);
    fireEvent.change(screen.getByRole("combobox", { name: "Event" }), { target: { value: "all" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Stage" }), { target: { value: "ready" } });
    expect(rows()).toEqual([]);
    expect(screen.getByText("Nothing matches")).toBeInTheDocument();
  });
});

describe("the item sheet", () => {
  it("adds an item, with the owner set to whoever adds it, and refuses one without a title", async () => {
    api.createContentItem.mockImplementation(async (input: Partial<ContentItem>) => item(input.title!, input));
    await show();
    fireEvent.click(screen.getByRole("button", { name: "New item" }));
    const sheet = await screen.findByRole("dialog", { name: "New item" });
    expect(within(sheet).getByRole("combobox", { name: "Owner" })).toHaveValue(ME);
    fireEvent.click(within(sheet).getByRole("button", { name: "Add" }));
    expect(within(sheet).getByText("Give it a title.")).toBeInTheDocument();
    expect(api.createContentItem).not.toHaveBeenCalled();

    fireEvent.change(within(sheet).getByRole("textbox", { name: "Title" }), { target: { value: "Stallholder interview" } });
    fireEvent.change(within(sheet).getByRole("combobox", { name: "Type" }), { target: { value: "reel" } });
    fireEvent.change(within(sheet).getByRole("combobox", { name: "Channel" }), { target: { value: "tiktok" } });
    fireEvent.change(within(sheet).getByLabelText("Date"), { target: { value: "2027-01-30" } });
    fireEvent.change(within(sheet).getByLabelText("Time"), { target: { value: "18:00" } });
    fireEvent.change(within(sheet).getByRole("textbox", { name: "Script or caption" }), { target: { value: "Say hi to **Sam**" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Add" }));
    await waitFor(() => expect(api.createContentItem).toHaveBeenCalled());
    expect(api.createContentItem.mock.calls[0][0]).toMatchObject({
      title: "Stallholder interview",
      kind: "reel",
      channel: "tiktok",
      stage: "idea",
      ownerId: ME,
      // 6 pm in Melbourne (daylight saving, +11).
      scheduledAt: "2027-01-30T07:00:00.000Z",
      script: "Say hi to **Sam**",
    });
    await waitFor(() => expect(within(column("idea")).getByRole("button", { name: "Stallholder interview" })).toBeInTheDocument());
  });

  it("copies the caption as plain text, and shows the results and campaign link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    api.getContentBoard.mockResolvedValue(
      boardOf([{ ...SCHEDULED, script: "Early bird ends **Friday**", campaignUrl: "https://sheltuh.test/events/night-market?utm_source=instagram&utm_medium=post&utm_campaign=summer-launch" }]),
    );
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Early bird" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit item" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Copy caption" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Early bird ends Friday"));
    expect(within(sheet).getByText("120 views · 9 tickets sold")).toBeInTheDocument();
    expect(within(sheet).getByText(/under campaign “summer-launch”/)).toBeInTheDocument();
    expect(within(sheet).getByRole("combobox", { name: "Tracking link" })).toBeInTheDocument();
    await waitFor(() => expect(within(sheet).getByRole("option", { name: "Instagram reel" })).toBeInTheDocument());
  });

  it("saves an edit with the version it showed, and shows someone else's version when theirs came first", async () => {
    api.updateContentItem.mockRejectedValueOnce(new ApiError(409, "Someone else changed this.", undefined, { code: "item_changed", item: { ...SCRIPT, title: "Lineup reveal (final)", version: 2 } }));
    api.updateContentItem.mockImplementationOnce(async (id: string, version: number, fields: Partial<ContentItem>) => ({ ...SCRIPT, ...fields, version: version + 1 }));
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Lineup reveal" }));
    let sheet = await screen.findByRole("dialog", { name: "Edit item" });
    fireEvent.change(within(sheet).getByRole("textbox", { name: "Notes" }), { target: { value: "Check the spelling" } });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(sheet).getByRole("alert")).toHaveTextContent("Someone else changed this item"));
    expect(within(sheet).getByRole("textbox", { name: "Title" })).toHaveValue("Lineup reveal (final)");
    expect(api.updateContentItem.mock.calls[0][1]).toBe(1);

    sheet = screen.getByRole("dialog", { name: "Edit item" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.updateContentItem).toHaveBeenCalledTimes(2));
    expect(api.updateContentItem.mock.calls[1][1]).toBe(2);
  });

  it("deletes an item after asking", async () => {
    api.deleteContentItem.mockResolvedValue(undefined);
    await show();
    fireEvent.click(screen.getByRole("button", { name: "Behind the scenes" }));
    const sheet = await screen.findByRole("dialog", { name: "Edit item" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete item" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(api.deleteContentItem).toHaveBeenCalledWith(IDEA.id, expect.any(Function)));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Behind the scenes" })).toBeNull());
  });
});

describe("campaigns", () => {
  it("lists campaigns with their items, and adds one", async () => {
    api.createContentCampaign.mockImplementation(async (input: { name: string }) => ({ ...CAMPAIGN, id: "66666666-6666-4666-8666-666666666666", name: input.name, eventIds: [] }));
    await show();
    fireEvent.click(screen.getByRole("button", { name: /Campaigns/ }));
    const sheet = await screen.findByRole("dialog", { name: "Campaigns" });
    expect(within(sheet).getByText("Summer launch")).toBeInTheDocument();
    expect(within(sheet).getByText("10 Jan 2027 to 6 Feb 2027 · 2 items")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("button", { name: "New campaign" }));
    const form = await screen.findByRole("dialog", { name: "New campaign" });
    fireEvent.click(within(form).getByRole("button", { name: "Add campaign" }));
    expect(within(form).getByText("Give the campaign a name.")).toBeInTheDocument();
    fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "Winter" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add campaign" }));
    await waitFor(() => expect(api.createContentCampaign).toHaveBeenCalledWith({ name: "Winter", goal: "", startsOn: null, endsOn: null, eventIds: [] }, expect.any(Function)));
    expect(await within(screen.getByRole("dialog", { name: "Campaigns" })).findByText("Winter")).toBeInTheDocument();
  });
});
