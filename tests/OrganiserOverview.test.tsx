// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OverviewContent from "@/components/dashboard/overview/OverviewContent";
import { DashFrameContext } from "@/components/dashboard/ui/DashFrameContext";
import type { OrganiserEventPerformance, OrganiserEventSummary, OrganiserOverview, OrganiserRecord } from "@/lib/api/types";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { rememberFramed } from "@/lib/organiser-frame-hint";
import { fakeAuthValue, FakeAuthProvider, switchableSession } from "./test-utils/fakeAuth";

/**
 * The organiser dashboard's Overview (Latte's frames 430:7340, 492:14153, 492:14487; organiser-dashboard
 * plan OD-4): the API's numbers in the drawn places, nothing made up, and the undrawn states (new
 * organiser, loading, error, not an organiser yet).
 */

const getOrganiserOverview = vi.fn();
vi.mock("@/lib/api/organiser-summary", () => ({
  getOrganiserOverview: (...args: unknown[]) => getOrganiserOverview(...args),
}));

type Organiser = Pick<OrganiserRecord, "organiserId" | "status" | "displayName" | "description"> &
  Partial<Pick<OrganiserRecord, "logoUrl" | "websiteUrl" | "instagramHandle" | "payoutsEnabled">>;
let organiser: Organiser | null = { organiserId: "org-1", status: "approved", displayName: "Here & Now", description: "Warehouse nights." };
let organiserError: string | null = null;
let organiserLoading = false;
/** Per account (by user id), when set: that account's record, or loading for an account not in it. */
let organisersByAccount: Record<string, Organiser> | null = null;
vi.mock("@/lib/auth/useOrganiser", async () => {
  const { useAuth } = await import("@/lib/auth/AuthContext");
  return {
    useOrganiser: () => {
      const auth = useAuth();
      if (organisersByAccount === null) return { loading: organiserLoading, organiser, error: organiserError, refetch: vi.fn() };
      if (auth.status !== "signed-in" || auth.userId === undefined) return { loading: false, organiser: null, error: null, refetch: vi.fn() };
      const own = organisersByAccount[auth.userId];
      return { loading: own === undefined, organiser: own ?? null, error: null, refetch: vi.fn() };
    },
  };
});

// Tuesday 17 November 2026, midday in Melbourne.
const NOW = new Date("2026-11-17T01:00:00.000Z");

function summary(overrides: Partial<OrganiserEventSummary> = {}): OrganiserEventSummary {
  return {
    eventId: "evt-here",
    title: "Here & Now",
    slug: "here-and-now",
    stage: "live",
    startsAt: "2026-11-21T06:00:00.000Z",
    endsAt: "2026-11-21T10:00:00.000Z",
    timeZone: "Australia/Melbourne",
    state: "VIC",
    venueName: "Interconnect Studio",
    suburb: "Collingwood",
    imageUrl: "/api/events/evt-here/image?v=2",
    ticketingMode: "sheltuh",
    free: false,
    ticketsSold: 86,
    capacity: 120,
    grossCents: 223_000,
    netCents: 210_000,
    ...overrides,
  };
}

function performance(overrides: Partial<OrganiserEventPerformance> = {}): OrganiserEventPerformance {
  return {
    eventId: "evt-here",
    title: "Here & Now",
    stage: "live",
    free: false,
    ticketsSold: 86,
    capacity: 120,
    grossCents: 223_000,
    netCents: 210_000,
    ticketsThisWeek: 23,
    ticketsPreviousWeek: 20,
    deltaPct: 15,
    ...overrides,
  };
}

function overview(overrides: Partial<OrganiserOverview> = {}): OrganiserOverview {
  return {
    thisWeek: {
      range: { from: "2026-11-11", to: "2026-11-17" },
      ticketsSold: 86,
      views: 412,
      viewsUnreliable: false,
      viewsComplete: true,
      newFollowers: 21,
    },
    highlight: summary(),
    upcoming: [
      summary(),
      summary({
        eventId: "evt-open",
        title: "Open Studio",
        slug: "open-studio",
        startsAt: "2026-11-22T00:00:00.000Z",
        venueName: "",
        suburb: "Coburg",
        imageUrl: undefined,
        free: true,
        ticketsSold: 12,
        capacity: 40,
        grossCents: 0,
      }),
    ],
    draftsCount: 2,
    eventsCount: 5,
    performance: [
      performance(),
      performance({ eventId: "evt-open", title: "Open Studio", free: true, ticketsSold: 12, capacity: 40, grossCents: 0, deltaPct: -10 }),
      performance({ eventId: "evt-zine", title: "Zine Fair", stage: "sold_out", ticketsSold: 140, capacity: 140, grossCents: 308_000, deltaPct: null }),
    ],
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  getOrganiserOverview.mockReset();
  organiser = { organiserId: "org-1", status: "approved", displayName: "Here & Now", description: "Warehouse nights." };
  organiserError = null;
  organiserLoading = false;
  organisersByAccount = null;
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

function renderOverview(auth: AuthContextValue = fakeAuthValue(), framed = false) {
  const page = (
    <FakeAuthProvider value={auth}>
      <OverviewContent />
    </FakeAuthProvider>
  );
  render(framed ? <DashFrameContext.Provider value="organiser">{page}</DashFrameContext.Provider> : page);
}

function manageLink(card: HTMLElement) {
  const link = card.querySelector("a[data-card-link]");
  if (!link) throw new Error("no card link");
  return link;
}

async function loaded() {
  await screen.findByRole("heading", { name: "Upcoming events" });
}

describe("Overview — the drawn page, from the API's numbers", () => {
  it("greets the organiser by name with today's date in Melbourne: neutral until the numbers arrive, in one line style", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview();
    expect(screen.getByRole("heading", { level: 1, name: "Welcome, Here & Now" })).toBeInTheDocument();
    const subline = screen.getByText("Tuesday, 17 November");
    expect(subline).toHaveClass("body-m", "text-muted");
    await loaded();
    expect(screen.getByRole("heading", { level: 1, name: "Welcome back, Here & Now!" })).toBeInTheDocument();
    // The same line, in the same style: nothing jumps when the numbers arrive.
    expect(screen.getByText("Tuesday, 17 November")).toBe(subline);
    expect(subline).toHaveClass("body-m", "text-muted");
    // Latte's grey "3" circle counts nothing defined: not drawn.
    expect(screen.queryByText("3", { exact: true })).toBeNull();
  });

  it("the banner: how much of the event selling now is sold, how many are left before its day, and Share event", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview();
    // Named with its event, so the region says what it's about.
    const banner = await screen.findByRole("region", { name: "Nice work! Here & Now is selling" });
    expect(banner).toHaveAttribute("data-surface", "signal");
    expect(banner).toHaveTextContent("Here & Now is 72% sold — 34 tickets left before Saturday.");
    // The visible words start its name (label in name), then the event.
    expect(within(banner).getByRole("button", { name: "Share event: Here & Now" })).toHaveTextContent("Share event→");
  });

  it("no banner without an event selling now (no stand-in)", async () => {
    getOrganiserOverview.mockResolvedValue(overview({ highlight: null }));
    renderOverview();
    await loaded();
    expect(screen.queryByText("Nice work!")).toBeNull();
    expect(screen.queryByRole("button", { name: /Share event/ })).toBeNull();
  });

  it("this week's three stats: tickets, page views and new followers, with a + when there are any", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview();
    const week = await screen.findByRole("region", { name: "This week" });
    const cards = within(week).getAllByText(/^(\+?\d[\d,]*)$/);
    expect(cards.map((card) => card.textContent)).toEqual(["+86", "+412", "+21"]);
    expect(within(week).getByText("Tickets this week")).toBeInTheDocument();
    expect(within(week).getByText("Event page views")).toBeInTheDocument();
    expect(within(week).getByText("New followers")).toBeInTheDocument();
    expect(within(week).queryByText(/weren’t counted/)).toBeNull();
  });

  it("says when some page views weren't counted, rather than passing a low number off as the whole", async () => {
    getOrganiserOverview.mockResolvedValue(
      overview({ thisWeek: { ...overview().thisWeek, viewsUnreliable: true, views: 1204 } }),
    );
    renderOverview();
    const week = await screen.findByRole("region", { name: "This week" });
    expect(within(week).getByText("+1,204")).toBeInTheDocument();
    expect(within(week).getByText("Some of this week’s page views weren’t counted, so the number may be low.")).toBeInTheDocument();
  });

  it("the next two events as cards: title, Live, date and place, sales, and Manage → to the event", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview();
    await loaded();
    const cards = document.querySelectorAll<HTMLElement>("[data-org-event-card]");
    expect(cards).toHaveLength(2);
    const [here, open] = cards;
    expect(within(here).getByRole("heading", { level: 3, name: "Here & Now" })).toBeInTheDocument();
    expect(within(here).getByText("Live")).toHaveAttribute("data-tag", "pop-up");
    expect(here).toHaveTextContent("Sat 21 Nov · Interconnect Studio");
    expect(here).toHaveTextContent("86 / 120 sold · A$2,230");
    expect(here.querySelector("img")).toHaveAttribute("alt", "");
    // The card draws the focus ring around itself for its link.
    expect(manageLink(here)).toHaveAttribute("data-card-link");
    expect(here.className).toContain("has-[[data-card-link]:focus-visible]:outline-2");
    const manage = within(here).getByRole("link", { name: "Manage Here & Now" });
    expect(manage).toHaveAttribute("href", "/dashboard/evt-here");
    expect(manage).toHaveTextContent("Manage→");
    // Free, no venue name (the suburb instead), no photo (the cream block).
    expect(open).toHaveTextContent("Sun 22 Nov · Coburg");
    expect(open).toHaveTextContent("12 / 40 sold · Free");
    expect(open.querySelector("img")).toBeNull();
    expect(open.querySelector("[data-card-image]")).toHaveAttribute("data-card-image", "none");
  });

  it("the drafts bar: how many, and Continue → to the Events tab's drafts; none without drafts", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview();
    await loaded();
    const bar = document.querySelector<HTMLElement>("[data-drafts-bar]");
    expect(bar).toHaveTextContent("Drafts · 2 events");
    expect(bar).toHaveAttribute("data-surface", "ink");
    expect(within(bar as HTMLElement).getByRole("link", { name: "Continue your drafts (2 events)" })).toHaveAttribute(
      "href",
      "/dashboard/events?filter=drafts",
    );
    cleanup();
    getOrganiserOverview.mockResolvedValue(overview({ draftsCount: 1 }));
    renderOverview();
    await loaded();
    expect(document.querySelector("[data-drafts-bar]")).toHaveTextContent("Drafts · 1 event");
    cleanup();
    getOrganiserOverview.mockResolvedValue(overview({ draftsCount: 0 }));
    renderOverview();
    await loaded();
    expect(document.querySelector("[data-drafts-bar]")).toBeNull();
  });

  it("no Performance column (Latte's FINAL frame 807:11407): the page is one column, with nothing past the drafts bar", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview();
    await loaded();
    expect(screen.queryByRole("region", { name: "Performance" })).toBeNull();
    expect(screen.queryByText("Performance")).toBeNull();
    expect(screen.queryByText(/New followers \(/)).toBeNull();
    expect(document.querySelector("[data-performance]")).toBeNull();
    const page = document.querySelector("[data-overview]");
    expect(page?.lastElementChild).toHaveAttribute("data-drafts-bar");
  });

  it("a card's \"—\" (nothing taken yet) is read as words", async () => {
    getOrganiserOverview.mockResolvedValue(overview({ upcoming: [summary({ ticketsSold: 0, grossCents: 0 })] }));
    renderOverview();
    await loaded();
    const card = document.querySelector<HTMLElement>("[data-org-event-card]");
    expect(card).toHaveTextContent("0 / 120 sold · —nothing sold yet");
    expect(within(card as HTMLElement).getByText("—")).toHaveAttribute("aria-hidden", "true");
    expect(within(card as HTMLElement).getByText("nothing sold yet")).toHaveClass("sr-only");
  });

  it("money keeps its cents when there are some", async () => {
    getOrganiserOverview.mockResolvedValue(overview({ upcoming: [summary({ grossCents: 123_456 })] }));
    renderOverview();
    await loaded();
    expect(document.querySelector("[data-org-event-card]")).toHaveTextContent("86 / 120 sold · A$1,234.56");
  });
});

/** A new organiser's Overview: nothing selling, nothing upcoming, no drafts. */
function nothingYet(overrides: Partial<OrganiserOverview> = {}) {
  return overview({
    thisWeek: { ...overview().thisWeek, ticketsSold: 0, views: 0, newFollowers: 0 },
    highlight: null,
    upcoming: [],
    draftsCount: 0,
    eventsCount: 0,
    performance: [],
    ...overrides,
  });
}

function step(key: string) {
  const row = document.querySelector<HTMLElement>(`[data-get-started-step="${key}"]`);
  if (!row) throw new Error(`no ${key} step`);
  return row;
}

describe("Overview — a new organiser (FINAL 807:11605)", () => {
  it("welcomes them to Sheltüh with the date (in mono) and \"Let's get your first event live\"; zeros, no banner or drafts bar", async () => {
    getOrganiserOverview.mockResolvedValue(nothingYet());
    renderOverview();
    expect(await screen.findByRole("heading", { level: 1, name: "Welcome to Sheltüh, Here & Now" })).toBeInTheDocument();
    const line = document.querySelector("[data-overview-subline]");
    expect(line).toHaveTextContent("Tue 17 Nov · Let’s get your first event live");
    // The returning organiser's line style (and the loading one's), with only the date in mono.
    expect(line).toHaveClass("body-m", "text-muted");
    expect(line).not.toHaveClass("font-mono");
    expect(screen.getByText("Tue 17 Nov")).toHaveClass("font-mono");
    const week = screen.getByRole("region", { name: "This week" });
    expect(within(week).getAllByText("0")).toHaveLength(3);
    expect(screen.queryByText("Nice work!")).toBeNull();
    expect(document.querySelector("[data-drafts-bar]")).toBeNull();
  });

  it("three steps in order, each saying whether it's done: profile, first event (Create event), payouts (Add bank account →)", async () => {
    getOrganiserOverview.mockResolvedValue(nothingYet());
    renderOverview();
    const steps = await screen.findByRole("region", { name: "Get started" });
    const list = within(steps).getByRole("list");
    // Said in so many words: Safari drops the list's semantics once its bullets are styled away.
    expect(list).toHaveAttribute("role", "list");
    const items = within(list).getAllByRole("listitem");
    expect(items.map((item) => item.getAttribute("data-get-started-step"))).toEqual(["profile", "event", "payouts"]);
    // No logo or links yet, no payouts: nothing is done.
    expect(within(step("profile")).getByText(/^Organiser profile/)).toHaveTextContent("Organiser profile (to do)");
    expect(within(step("profile")).getByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/dashboard/profile");
    expect(within(step("event")).getByText(/^Create your first event/)).toHaveTextContent("(to do)");
    expect(within(step("event")).getByRole("link", { name: "Create event" })).toHaveAttribute("href", "/dashboard/new");
    expect(step("event")).toHaveTextContent("Your first paid event is checked by Sheltüh before it goes live.");
    expect(within(step("payouts")).getByText(/^Connect payouts/)).toHaveTextContent("(to do)");
    expect(within(step("payouts")).getByRole("link", { name: "Add bank account" })).toHaveAttribute("href", "/dashboard/payouts");
    for (const key of ["profile", "event", "payouts"]) expect(step(key)).not.toHaveAttribute("data-done");
    // Create event is the steps' (the Upcoming well doesn't repeat it).
    expect(screen.getAllByRole("link", { name: "Create event" })).toHaveLength(1);
  });

  it("the profile step is done with a logo, a bio and a link; payouts with payouts enabled (as the Payouts page reads it)", async () => {
    organiser = {
      organiserId: "org-1",
      status: "approved",
      displayName: "Print Club",
      description: "Risograph nights.",
      logoUrl: "/api/organisers/org-1/logo?v=1",
      instagramHandle: "printclub",
      payoutsEnabled: true,
    };
    getOrganiserOverview.mockResolvedValue(nothingYet());
    renderOverview();
    await screen.findByRole("region", { name: "Get started" });
    expect(step("profile")).toHaveAttribute("data-done");
    expect(step("profile")).toHaveTextContent("Organiser profile (done)Done — buyers see your name, logo and links.");
    expect(within(step("profile")).queryByRole("link")).toBeNull();
    expect(step("payouts")).toHaveAttribute("data-done");
    expect(within(step("payouts")).queryByRole("link")).toBeNull();
    expect(step("event")).not.toHaveAttribute("data-done");
  });

  it("a logo without any link isn't a complete profile", async () => {
    organiser = { organiserId: "org-1", status: "approved", displayName: "Print Club", description: "Risograph nights.", logoUrl: "/api/organisers/org-1/logo?v=1" };
    getOrganiserOverview.mockResolvedValue(nothingYet());
    renderOverview();
    await screen.findByRole("region", { name: "Get started" });
    expect(step("profile")).not.toHaveAttribute("data-done");
  });

  it("Upcoming is a grey well: No events yet, and what will show there", async () => {
    getOrganiserOverview.mockResolvedValue(nothingYet());
    renderOverview();
    await loaded();
    const well = document.querySelector("[data-upcoming-empty]");
    expect(well).toHaveClass("bg-surface");
    expect(well).toHaveTextContent("No events yet");
    expect(well).toHaveTextContent("Your events show up here with tickets sold, page views and check-ins.");
  });

  it("with drafts (or anything upcoming) it isn't new: Welcome back, no steps, and Upcoming's well offers Create event", async () => {
    getOrganiserOverview.mockResolvedValue(nothingYet({ draftsCount: 1, eventsCount: 1 }));
    renderOverview();
    expect(await screen.findByRole("heading", { level: 1, name: "Welcome back, Here & Now!" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Get started" })).toBeNull();
    const well = document.querySelector<HTMLElement>("[data-upcoming-empty]");
    if (!well) throw new Error("no well");
    expect(well).toHaveTextContent("No upcoming events");
    expect(within(well).getByRole("link", { name: "Create event" })).toHaveAttribute("href", "/dashboard/new");
    expect(document.querySelector("[data-drafts-bar]")).not.toBeNull();
  });

  it("an organiser whose events have all ended isn't new: Welcome back, no steps, and Upcoming's well offers Create event", async () => {
    // Nothing selling, upcoming or in draft, as for a new organiser: only eventsCount tells them apart.
    getOrganiserOverview.mockResolvedValue(nothingYet({ eventsCount: 3 }));
    renderOverview();
    expect(await screen.findByRole("heading", { level: 1, name: "Welcome back, Here & Now!" })).toBeInTheDocument();
    expect(screen.getByText("Tuesday, 17 November")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Get started" })).toBeNull();
    expect(document.querySelector("[data-new-organiser]")).toBeNull();
    const well = document.querySelector<HTMLElement>("[data-upcoming-empty]");
    if (!well) throw new Error("no well");
    expect(well).toHaveTextContent("No upcoming events");
    expect(within(well).getByRole("link", { name: "Create event" })).toHaveAttribute("href", "/dashboard/new");
  });

  it("an organiser with events has no steps", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview();
    await loaded();
    expect(screen.queryByRole("region", { name: "Get started" })).toBeNull();
    expect(document.querySelector("[data-new-organiser]")).toBeNull();
  });
});

describe("Overview — loading and errors (not drawn)", () => {
  it("loading: a neutral greeting over the date (new or returning isn't known yet), then the loader in place of the numbers", () => {
    getOrganiserOverview.mockReturnValue(new Promise(() => {}));
    renderOverview();
    expect(screen.getByRole("heading", { level: 1, name: "Welcome, Here & Now" })).toBeInTheDocument();
    expect(screen.getByText("Tuesday, 17 November")).toHaveClass("body-m");
    expect(screen.queryByText(/Let’s get your first event live/)).toBeNull();
    expect(screen.getByRole("progressbar", { name: "Loading your overview" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "This week" })).toBeNull();
  });

  it("an error is shown (never swallowed), with Try again, which stays (busy) while it loads, then focus goes to the heading", async () => {
    let answer: (value: OrganiserOverview) => void = () => {};
    getOrganiserOverview.mockRejectedValueOnce(new Error("Too many requests. Try again in a minute."));
    getOrganiserOverview.mockReturnValueOnce(new Promise<OrganiserOverview>((resolve) => (answer = resolve)));
    renderOverview();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Your overview couldn’t load.");
    expect(alert).toHaveTextContent("Too many requests. Try again in a minute.");
    // Neutral: whether they're new isn't known.
    expect(screen.getByRole("heading", { level: 1, name: "Welcome, Here & Now" })).toBeInTheDocument();
    expect(screen.getByText("Tuesday, 17 November")).toHaveClass("body-m");
    const again = screen.getByRole("button", { name: "Try again" });
    again.focus();
    fireEvent.click(again);
    // Still there, busy, and still focused: focus isn't dropped while it loads.
    expect(screen.getByRole("button", { name: "Try again" })).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
    answer(overview());
    await loaded();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    expect(getOrganiserOverview).toHaveBeenCalledTimes(2);
  });

  it("a Try again that fails again keeps the error and its button", async () => {
    getOrganiserOverview.mockRejectedValueOnce(new Error("First."));
    getOrganiserOverview.mockRejectedValueOnce(new Error("Second."));
    renderOverview();
    await screen.findByText("First.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Second.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).not.toHaveAttribute("aria-disabled");
  });

  it("asks only for the organiser's own overview, with their own account's token", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    const auth = fakeAuthValue({ userId: "u1", email: "org@example.com" });
    renderOverview(auth);
    await loaded();
    expect(getOrganiserOverview).toHaveBeenCalledWith(expect.any(Function), expect.objectContaining({ signal: expect.any(AbortSignal) }));
    const getToken = getOrganiserOverview.mock.calls[0][0] as () => Promise<string>;
    await expect(getToken()).resolves.toBe("fake-access-token");
    expect(auth.getAccessTokenFor).toHaveBeenCalledWith({ userId: "u1", email: "org@example.com" });
  });

  it("with someone else's session by then (another tab signed in), it stays loading: no error, no numbers", async () => {
    const session = switchableSession({ userId: "u1" });
    getOrganiserOverview.mockImplementation(async (getToken: () => Promise<string>) => {
      await getToken();
      return overview();
    });
    session.become({ userId: "u2" });
    renderOverview(fakeAuthValue({ userId: "u1", ...session.auth }));
    await waitFor(() => expect(session.auth.getAccessTokenFor).toHaveBeenCalledWith({ userId: "u1", email: "organiser@example.com" }));
    await act(async () => {});
    expect(screen.getByRole("progressbar", { name: "Loading your overview" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("region", { name: "This week" })).toBeNull();
  });
});

describe("Overview — the welcome after joining with an organiser link", () => {
  it("an organiser with events: says welcome once (?welcome=organiser), focused, and takes the parameter out of the address bar", async () => {
    organiser = { organiserId: "org-1", status: "approved", displayName: "Neon Collective", description: "Warehouse nights." };
    getOrganiserOverview.mockResolvedValue(overview());
    window.history.replaceState(null, "", "/dashboard?welcome=organiser");
    renderOverview();
    const welcome = await screen.findByText("Welcome to Sheltüh, Neon Collective.");
    const box = welcome.closest("[tabindex='-1']");
    await waitFor(() => expect(box).toHaveFocus());
    expect(screen.getByRole("heading", { level: 1, name: "Welcome, Neon Collective!" })).toBeInTheDocument();
    expect(box).toHaveTextContent(/set up payouts before selling paid tickets\. Your first paid event is checked/);
    expect(within(box as HTMLElement).getByRole("link", { name: "your profile" })).toHaveAttribute("href", "/dashboard/profile");
    expect(window.location.search).toBe("");
    expect(window.location.pathname).toBe("/dashboard");
  });

  it("a new organiser: one welcome (the heading, focused on arrival), no notice; the steps say the first paid event is checked", async () => {
    organiser = { organiserId: "org-1", status: "approved", displayName: "Neon Collective", description: "Warehouse nights." };
    getOrganiserOverview.mockResolvedValue(nothingYet());
    window.history.replaceState(null, "", "/dashboard?welcome=organiser");
    renderOverview();
    const heading = await screen.findByRole("heading", { level: 1, name: "Welcome to Sheltüh, Neon Collective" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(document.querySelector("[data-joined-welcome]")).toBeNull();
    expect(screen.getAllByText(/Welcome/)).toEqual([heading]);
    expect(step("event")).toHaveTextContent("Your first paid event is checked by Sheltüh before it goes live.");
    expect(window.location.search).toBe("");
  });

  it("while the numbers load, no notice yet (new or not isn't known), and nothing takes focus", () => {
    getOrganiserOverview.mockReturnValue(new Promise(() => {}));
    window.history.replaceState(null, "", "/dashboard?welcome=organiser");
    renderOverview();
    expect(screen.getByRole("heading", { level: 1, name: "Welcome, Here & Now" })).not.toHaveFocus();
    expect(document.querySelector("[data-joined-welcome]")).toBeNull();
  });

  it("a new organiser's heading isn't focused without it", async () => {
    getOrganiserOverview.mockResolvedValue(nothingYet());
    window.history.replaceState(null, "", "/dashboard");
    renderOverview();
    expect(await screen.findByRole("heading", { level: 1, name: "Welcome to Sheltüh, Here & Now" })).not.toHaveFocus();
  });

  it("says nothing without it", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    window.history.replaceState(null, "", "/dashboard");
    renderOverview();
    await loaded();
    expect(screen.queryByText(/Welcome to Sheltüh/)).toBeNull();
  });
});

describe("Overview — anyone who isn't an approved organiser", () => {
  it("signed out: Sign in, and no API call", () => {
    renderOverview(fakeAuthValue({ status: "signed-out" }));
    expect(screen.getByRole("heading", { level: 1, name: "Overview" })).toBeInTheDocument();
    expect(screen.getByText("Sign in to see your dashboard.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(getOrganiserOverview).not.toHaveBeenCalled();
  });

  it("demo mode (no accounts here): says so, and no API call", () => {
    renderOverview(fakeAuthValue({ configured: false }));
    expect(screen.getByRole("alert")).toHaveTextContent("Accounts aren’t configured in this environment yet.");
    expect(getOrganiserOverview).not.toHaveBeenCalled();
  });

  it("an applicant: their application's state and the way to it", () => {
    organiser = { organiserId: "org-1", status: "pending", displayName: "Here & Now", description: "Warehouse nights." };
    renderOverview();
    expect(screen.getByText("Your organiser application is still pending review.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View application" })).toHaveAttribute("href", "/organisers/apply");
    expect(getOrganiserOverview).not.toHaveBeenCalled();
  });

  it("the organiser record failing to load is shown", () => {
    organiser = null;
    organiserError = "Couldn't load your organiser status.";
    renderOverview();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your organiser status.");
  });
});

describe("Overview — in the frame", () => {
  it("keeps to the frame's padding: one column the panel's full width, no column of its own beside it", async () => {
    getOrganiserOverview.mockResolvedValue(overview());
    renderOverview(fakeAuthValue(), true);
    await loaded();
    const page = document.querySelector("[data-overview]");
    expect(page).toHaveClass("flex", "flex-col", "gap-8");
    expect(page?.className).not.toMatch(/-mx-|-mb-|-mt-|flex-row/);
    expect(screen.queryByRole("region", { name: "Performance" })).toBeNull();
  });
});

describe("Overview — asked for alongside the organiser record", () => {
  const auth = () => fakeAuthValue({ userId: "u1" });

  it("for a returning organiser (this browser's hint), the numbers are asked for while the record still loads", () => {
    getOrganiserOverview.mockReturnValue(new Promise(() => {}));
    organiserLoading = true;
    organiser = null;
    rememberFramed("u1", true);
    renderOverview(auth());
    expect(getOrganiserOverview).toHaveBeenCalledTimes(1);
    // The gate still waits for the record before showing anything of the organiser's.
    expect(screen.queryByRole("heading", { name: /Welcome/ })).toBeNull();
  });

  it("without the hint, or for anyone who isn't an approved organiser, nothing is asked for", () => {
    organiserLoading = true;
    organiser = null;
    renderOverview(auth());
    expect(getOrganiserOverview).not.toHaveBeenCalled();
    cleanup();

    organiserLoading = false;
    organiser = { organiserId: "org-1", status: "pending", displayName: "Here & Now", description: "Warehouse nights." };
    rememberFramed("u1", true);
    renderOverview(auth());
    expect(getOrganiserOverview).not.toHaveBeenCalled();
  });
});

describe("Overview — a switch of accounts (the frame stays mounted)", () => {
  const A = fakeAuthValue({ userId: "u-a", email: "a@example.com" });
  const B = fakeAuthValue({ userId: "u-b", email: "b@example.com" });
  const aOrganiser: Organiser = { organiserId: "org-a", status: "approved", displayName: "Here & Now", description: "Warehouse nights." };
  const bOrganiser: Organiser = { organiserId: "org-b", status: "approved", displayName: "Other Rooms", description: "Warehouse nights." };
  const aNumbers = () => overview();
  const bNumbers = () => overview({ thisWeek: { ...overview().thisWeek, ticketsSold: 3, views: 7, newFollowers: 1 } });
  const noAs = () => {
    expect(screen.queryByText("+86")).toBeNull();
    expect(screen.queryByText("+412")).toBeNull();
    expect(screen.queryByText("Welcome back, Here & Now!")).toBeNull();
  };

  function page(auth: AuthContextValue) {
    return (
      <FakeAuthProvider value={auth}>
        <OverviewContent />
      </FakeAuthProvider>
    );
  }

  async function aWithNumbers() {
    organisersByAccount = { "u-a": aOrganiser };
    getOrganiserOverview.mockResolvedValueOnce(aNumbers());
    const view = render(page(A));
    const week = await screen.findByRole("region", { name: "This week" });
    expect(within(week).getByText("+86")).toBeInTheDocument();
    return view;
  }

  async function bArrives(rerender: (ui: React.ReactElement) => void) {
    let answer: (value: OrganiserOverview) => void = () => {};
    getOrganiserOverview.mockReturnValueOnce(new Promise<OrganiserOverview>((resolve) => (answer = resolve)));
    rerender(page(B));
    noAs();
    return (value: OrganiserOverview) => answer(value);
  }

  it("B, an approved organiser already known: loading, never A's numbers, and B's own asked for", async () => {
    const { rerender } = await aWithNumbers();
    organisersByAccount = { "u-a": aOrganiser, "u-b": bOrganiser };
    const answer = await bArrives(rerender);
    expect(screen.getByRole("heading", { level: 1, name: "Welcome, Other Rooms" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Loading your overview" })).toBeInTheDocument();
    expect(getOrganiserOverview).toHaveBeenCalledTimes(2);
    answer(bNumbers());
    const week = await screen.findByRole("region", { name: "This week" });
    expect(screen.getByRole("heading", { level: 1, name: "Welcome back, Other Rooms!" })).toBeInTheDocument();
    expect(within(week).getByText("+3")).toBeInTheDocument();
    noAs();
  });

  it("B with this browser's hint, its record still loading: B's asked for at once, and A's never shown while it arrives", async () => {
    const { rerender } = await aWithNumbers();
    rememberFramed("u-b", true);
    const answer = await bArrives(rerender);
    // The hint asks for B's numbers alongside B's record; the gate waits for the record.
    expect(getOrganiserOverview).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("region", { name: "This week" })).toBeNull();
    organisersByAccount = { "u-a": aOrganiser, "u-b": bOrganiser };
    rerender(page(B));
    noAs();
    expect(screen.getByRole("progressbar", { name: "Loading your overview" })).toBeInTheDocument();
    answer(bNumbers());
    expect(within(await screen.findByRole("region", { name: "This week" })).getByText("+3")).toBeInTheDocument();
    noAs();
    expect(getOrganiserOverview).toHaveBeenCalledTimes(2);
  });

  it("B without the hint: nothing of A's while B's record loads, then B's own numbers once it's approved", async () => {
    const { rerender } = await aWithNumbers();
    const answer = await bArrives(rerender);
    expect(getOrganiserOverview).toHaveBeenCalledTimes(1);
    organisersByAccount = { "u-a": aOrganiser, "u-b": bOrganiser };
    rerender(page(B));
    noAs();
    expect(getOrganiserOverview).toHaveBeenCalledTimes(2);
    answer(bNumbers());
    expect(within(await screen.findByRole("region", { name: "This week" })).getByText("+3")).toBeInTheDocument();
    noAs();
  });

  it("signing out and back in as B starts again too", async () => {
    const { rerender } = await aWithNumbers();
    rerender(page(fakeAuthValue({ status: "signed-out", userId: undefined, email: undefined })));
    expect(screen.getByText("Sign in to see your dashboard.")).toBeInTheDocument();
    organisersByAccount = { "u-a": aOrganiser, "u-b": bOrganiser };
    const answer = await bArrives(rerender);
    expect(getOrganiserOverview).toHaveBeenCalledTimes(2);
    answer(bNumbers());
    expect(within(await screen.findByRole("region", { name: "This week" })).getByText("+3")).toBeInTheDocument();
  });
});
