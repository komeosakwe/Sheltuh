// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import EditorPanel from "@/components/dashboard/editor/manage/EditorPanel";
import { duplicateEventInput, whenLine } from "@/components/dashboard/editor/manage/manage-summary";
import { compactWhen } from "@/components/dashboard/editor/StepsParts";
import type { EventRecord } from "@/lib/api/types";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";
import { LISTING_READY } from "./test-utils/listingReady";
import { SHOW_YEAR } from "./test-utils/show-year";

// The Manage event page (an organiser's saved event, layout="manage"; FINAL frames 807:11475, 807:11533,
// 807:12470 and the More menu 941:30939): its tabs, More ⋯, the chevron settings and Submit for review.

const push = vi.fn();
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const createEventDraft = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    ...actual,
    updateEventDraft: vi.fn(),
    createEventDraft: (...args: unknown[]) => createEventDraft(...args),
    publishEvent: vi.fn(),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
    releaseTickets: vi.fn(),
    setTicketLock: vi.fn(),
  };
});
vi.mock("@/lib/api/analytics", () => ({ getEventAnalytics: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/api/holder-messages", () => ({
  getHolderMessages: vi.fn(() => new Promise(() => {})),
  sendHolderMessage: vi.fn(),
}));
const listPromoCodes = vi.fn();
vi.mock("@/lib/api/promo-codes", () => ({
  listPromoCodes: (...args: unknown[]) => listPromoCodes(...args),
  createPromoCode: vi.fn(),
  updatePromoCode: vi.fn(),
  deletePromoCode: vi.fn(),
}));
const downloadEventOrdersCsv = vi.fn();
vi.mock("@/lib/api/event-orders", () => ({ downloadEventOrdersCsv: (...args: unknown[]) => downloadEventOrdersCsv(...args) }));

// jsdom has no modal dialogs: the panels are given what a browser does.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});
afterEach(() => {
  cleanup();
  unstubMatchMedia();
});
beforeEach(() => {
  stubMatchMedia();
  for (const fn of [push, createEventDraft, downloadEventOrdersCsv, listPromoCodes]) fn.mockReset();
});

const EVENT: EventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "neon-static",
  title: "Neon Static",
  // What an organiser's publish needs (lib/listing-requirements.ts), About (the description) included.
  ...LISTING_READY,
  category: "live-music",
  venueName: "The Tote",
  venueAddress: "71 Johnston St",
  suburb: "Collingwood",
  location: CONFIRMED_PIN_LOCATION,
  startsAt: `${SHOW_YEAR}-03-06T09:00:00.000Z`,
  endsAt: `${SHOW_YEAR}-03-06T12:30:00.000Z`,
  organiserName: "Static Collective",
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  status: "draft",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-20T00:00:00.000Z",
};

function renderManage(overrides: Partial<EventRecord> = {}, organiser: { payoutsEnabled?: boolean; eventReviewRequired?: boolean } = {}) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={{ ...EVENT, ...overrides }} payoutsEnabled onSaved={vi.fn()} layout="manage" {...organiser} />
    </FakeAuthProvider>,
  );
}

const tabs = () => within(screen.getByRole("navigation", { name: "Event pages" }));
const openMore = () => {
  fireEvent.click(screen.getByRole("button", { name: "More ⋯" }));
  return within(screen.getByRole("menu", { name: "More actions" }));
};

describe("Manage event — tabs", () => {
  it("is on Overview, with the other pages greyed out while the draft has never been sent", () => {
    renderManage();
    expect(tabs().getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    for (const name of ["Insights", "Orders", "Check-in"]) {
      expect(tabs().queryByRole("link", { name })).toBeNull();
      expect(tabs().getByText(name).closest("[data-manage-tab]")).toHaveAttribute("aria-disabled", "true");
    }
  });

  it("links a live Sheltüh-ticketed event's Insights, Orders and Check-in, each to its own page", () => {
    renderManage({ status: "published", ticketingMode: "sheltuh", ticketsSold: { ga: 4 } });
    expect(tabs().getByRole("link", { name: "Insights" })).toHaveAttribute("href", "/dashboard/events/evt-1/analytics");
    expect(tabs().getByRole("link", { name: /^Orders/ })).toHaveAttribute("href", "/dashboard/events/evt-1/orders");
    // Orders lists everyone with a ticket, so there's no second tab to it; how many have sold is in the Insights box.
    const pages = tabs().getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(new Set(pages).size).toBe(pages.length);
    expect(screen.getByRole("region", { name: "Insights" })).toHaveTextContent("4 / 10 sold");
    expect(tabs().getByRole("link", { name: "Check-in" })).toHaveAttribute("href", "/dashboard/evt-1/check-in");
  });

  it("has no Orders or Check-in for an event ticketed on another site", () => {
    renderManage({ status: "published", ticketingMode: "external", externalTicketUrl: "https://example.com/t", ticketTypes: [] });
    expect(tabs().getByRole("link", { name: "Insights" })).toBeInTheDocument();
    for (const name of [/^Orders/, "Check-in"]) expect(tabs().queryByRole("link", { name })).toBeNull();
  });

  it("opens Check-in only once the event is live", () => {
    renderManage({ status: "pending_review" });
    expect(tabs().getByRole("link", { name: "Insights" })).toBeInTheDocument();
    expect(tabs().queryByRole("link", { name: "Check-in" })).toBeNull();
  });
});

describe("Manage event — More ⋯", () => {
  it("lists the frame's rows, the attendee list as CSV; a draft can't copy a link it doesn't have", () => {
    renderManage();
    const menu = openMore();
    expect(menu.getByRole("menuitem", { name: "Preview event page" })).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: "Copy event link" })).toHaveAttribute("aria-disabled", "true");
    expect(menu.getByRole("menuitem", { name: "Duplicate event" })).toBeInTheDocument();
    expect(menu.getByRole("menuitem", { name: /Download attendee list/ })).toHaveTextContent("CSV");
    // Links can be made before launch, so a draft has a way to them (its Insights tab is off).
    expect(menu.getByRole("menuitem", { name: "Tracking links" })).toHaveAttribute("href", "/dashboard/events/evt-1/analytics#links");
    // No public page yet: no poster QR code either.
    expect(menu.queryByRole("menuitem", { name: "QR code" })).toBeNull();
  });

  it("links a live event's QR code and copies its link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    renderManage({ status: "published", ticketingMode: "sheltuh" });
    let menu = openMore();
    expect(menu.getByRole("menuitem", { name: "QR code" })).toHaveAttribute("href", "/dashboard/events/evt-1/qr");
    fireEvent.click(menu.getByRole("menuitem", { name: "Copy event link" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/events/neon-static`));
    expect(await screen.findByText("Event link copied.")).toBeInTheDocument();
    menu = openMore();
    expect(menu.getByRole("menuitem", { name: "Copy event link" })).not.toHaveAttribute("aria-disabled");
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("duplicates the event as a new draft and opens it", async () => {
    createEventDraft.mockResolvedValue({ ...EVENT, eventId: "evt-copy" });
    renderManage({ status: "published", ticketingMode: "sheltuh" });
    fireEvent.click(openMore().getByRole("menuitem", { name: "Duplicate event" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/dashboard/evt-copy"));
    expect(createEventDraft.mock.calls[0][0]).toMatchObject({ title: "Neon Static", category: "live-music" });
  });
});

describe("Manage event — settings", () => {
  it("draws each setting as a button with its value, opening the Settings panel", () => {
    renderManage({ status: "published", ticketingMode: "sheltuh" });
    const fee = screen.getByRole("button", { name: /^Booking fee / });
    expect(fee).toHaveAttribute("aria-controls", "panel-settings");
    fireEvent.click(fee);
    expect(screen.getByRole("heading", { name: "Settings" })).toBeInTheDocument();
    // Every event is public: there is no setting to show for it (owner decision, December 2026).
    expect(screen.queryByText("Who can find this event?")).toBeNull();
  });

  it("a live event's Tickets value opens its tickets panel", () => {
    renderManage({ status: "published", ticketingMode: "sheltuh" });
    expect(screen.getByRole("button", { name: /^Tickets / })).toHaveAttribute("aria-controls", "panel-live-tickets");
  });

  it("tells a screen reader why a live event that has ended can't be edited here", () => {
    // A live event still on sale can be edited (ManageEventFields.test.tsx); once it's ended, it can't.
    renderManage({ status: "published", ticketingMode: "sheltuh", startsAt: "2026-03-06T09:00:00.000Z", endsAt: "2026-03-06T12:30:00.000Z" });
    expect(screen.getByText(/This event can.t be edited while it.s published/)).toBeInTheDocument();
  });
});

describe("Manage event — Submit for review", () => {
  it("a draft's top bar sends it in through the publish panel", () => {
    renderManage();
    const submit = screen.getByRole("button", { name: "Submit for review" });
    expect(submit).toHaveAttribute("aria-controls", "panel-publish");
    fireEvent.click(submit);
    expect(document.getElementById("panel-publish")).toHaveAttribute("open");
  });

  it("a removed event is resubmitted", () => {
    renderManage({ status: "rejected", rejectionReason: "Needs a clearer photo." });
    expect(screen.getByRole("button", { name: "Resubmit for review" })).toBeInTheDocument();
  });
});

describe("Manage event — summary lines", () => {
  const zone = "Australia/Melbourne";

  it("whenLine says the meridiem once on the same day, then the zone", () => {
    expect(whenLine(`${SHOW_YEAR}-03-06T09:00:00.000Z`, `${SHOW_YEAR}-03-06T12:30:00.000Z`, zone)).toMatch(new RegExp(`^Sat 6 Mar ${SHOW_YEAR} · 8:00 – 11:30 pm AEDT$`));
    expect(whenLine(undefined, undefined, zone)).toBe("");
  });

  it("compactWhen is the phone card's short date", () => {
    expect(compactWhen(`${SHOW_YEAR}-03-06T09:00:00.000Z`, `${SHOW_YEAR}-03-06T12:00:00.000Z`, zone)).toMatch(/^Sat 6 Mar · 8–11 pm$/);
    expect(compactWhen(undefined, undefined, zone)).toBe("");
  });

  it("duplicateEventInput copies the event with new ticket ids and no pin", () => {
    let n = 0;
    const input = duplicateEventInput(EVENT, () => `new-${++n}`);
    expect(input).toMatchObject({ title: "Neon Static", venueName: "The Tote", start: { date: `${SHOW_YEAR}-03-06`, time: "20:00" } });
    expect(input.ticketTypes).toEqual([expect.objectContaining({ id: "new-1", name: "General admission", priceCents: 3000 })]);
    expect(input).not.toHaveProperty("location");
  });
});

describe("Manage event — a panel's own close", () => {
  it("a dialog inside a panel (the venue's Check the pin) closing doesn't close the panel", () => {
    const onClose = vi.fn();
    render(
      <EditorPanel name="venue" open onClose={onClose} title="Venue">
        <dialog data-testid="inner" />
      </EditorPanel>,
    );
    fireEvent(screen.getByTestId("inner"), new Event("close"));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent(document.getElementById("panel-venue") as HTMLDialogElement, new Event("close"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Manage event — Promo codes", () => {
  const row = () => screen.queryByRole("button", { name: "Promo codes Manage" });

  it.each([
    ["a draft", {}],
    ["one waiting for review", { status: "pending_review" }],
    ["a live event", { status: "published", ticketingMode: "sheltuh" }],
    ["a past one", { status: "published", startsAt: "2026-03-06T09:00:00.000Z", endsAt: "2026-03-06T12:30:00.000Z" }],
  ] satisfies [string, Partial<EventRecord>][])("%s has the row; its panel reads the codes when it opens, outside the event's form", async (_name, over) => {
    listPromoCodes.mockResolvedValue({ items: [] });
    renderManage(over);
    const button = row();
    if (!button) throw new Error("no Promo codes row");
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(listPromoCodes).not.toHaveBeenCalled();
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "Promo codes" });
    await waitFor(() => expect(listPromoCodes).toHaveBeenCalledTimes(1));
    expect(listPromoCodes.mock.calls[0][0]).toBe("evt-1");
    expect(dialog.closest("form")).toBeNull();
  });

  it("isn't there for an event ticketed on another site", () => {
    renderManage({ status: "published", ticketingMode: "external", externalTicketUrl: "https://example.com/t", ticketTypes: [] });
    expect(row()).toBeNull();
  });
});

describe("Manage event — the Publish panel", () => {
  const openPublish = () => {
    fireEvent.click(screen.getByRole("button", { name: /^(Submit|Resubmit) for review/ }));
    return within(screen.getByRole("dialog", { name: /^(Publish|Resubmit for review)$/ }));
  };
  const todo = () => [...document.querySelectorAll("[data-publish-checklist] [data-check]")].map((row) => row.getAttribute("data-check"));

  it("nothing missing: one line, then the question", () => {
    renderManage();
    const panel = openPublish();
    expect(panel.getByText("Ready to publish.")).toBeInTheDocument();
    expect(document.querySelector("[data-publish-checklist]")).toBeNull();
    expect(panel.getByRole("button", { name: "Publish now" })).toBeInTheDocument();
  });

  it("lists only what's missing, each with the way to it", () => {
    renderManage({ description: "", venueAddress: "" });
    const panel = openPublish();
    expect(todo()).toEqual(["description", "venue"]);
    expect(panel.getByRole("button", { name: "Go to Description: Add a description" })).toBeInTheDocument();
    expect(panel.queryByText("Ready to publish.")).toBeNull();
  });

  it("payouts missing: asked for once, with one link, and no publish that can't go through", () => {
    renderManage({}, { payoutsEnabled: false });
    expect(screen.getByRole("button", { name: "Submit for review" })).toHaveAccessibleDescription(/Needed to sell paid tickets/);
    const panel = openPublish();
    expect(todo()).toEqual(["payouts"]);
    expect(panel.getAllByRole("link", { name: "Set up payouts" })).toHaveLength(1);
    expect(panel.getByText(/Save your changes first\./)).toBeInTheDocument();
    for (const name of ["Publish now", "Publish…"]) expect(panel.queryByRole("button", { name })).toBeNull();
  });

  it("payouts missing on an event sent back: the same, with no Send for review", () => {
    renderManage({ status: "rejected", rejectionReason: "Add the set times." }, { payoutsEnabled: false });
    const panel = openPublish();
    expect(todo()).toEqual(["payouts"]);
    expect(panel.queryByRole("button", { name: "Send for review" })).toBeNull();
  });

  it("free tickets need no payouts", () => {
    renderManage({ ticketTypes: [{ ...EVENT.ticketTypes[0], priceCents: 0 }] }, { payoutsEnabled: false });
    const panel = openPublish();
    expect(panel.getByText("Ready to publish.")).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Publish now" })).toBeInTheDocument();
  });

  it("events Sheltüh checks first: ready to send, not to publish", () => {
    renderManage({}, { eventReviewRequired: true });
    const panel = openPublish();
    expect(panel.getByText("Ready to send for review.")).toBeInTheDocument();
    expect(panel.getByRole("button", { name: "Send for review" })).toBeInTheDocument();
  });
});

describe("Manage event — the Tickets panel's booking fee", () => {
  it("is one choice for the event, the same as the page's Booking fee setting", () => {
    renderManage();
    fireEvent.click(screen.getByRole("button", { name: /^Capacity/ }));
    const panel = within(screen.getByRole("dialog", { name: "Tickets" }));
    expect(panel.queryByLabelText("Who pays the booking fee?")).toBeNull();
    fireEvent.click(panel.getByRole("radio", { name: "I absorb it" }));
    // A$30, less 6% + A$0.50.
    expect(panel.getByText(/^Buyer pays/, { selector: "[data-ticket-fee-line]" })).toHaveTextContent("Buyer pays A$30. You get A$27.70.");
    expect(document.querySelector("select[aria-labelledby='option-fee']")).toHaveValue("organiser-absorbs");
  });
});
