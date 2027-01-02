// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EditEventPageContent from "@/components/dashboard/EditEventPageContent";
import NewEventPageContent from "@/components/dashboard/NewEventPageContent";
import { ApiError } from "@/lib/api/client";
import { PAYOUTS_REQUIRED_CODE } from "@/lib/api/events";
import type { EventRecord, OrganiserRecord } from "@/lib/api/types";
import { showStep } from "./test-utils/editorSteps";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";
import { LISTING_READY } from "./test-utils/listingReady";
import { SHOW_YEAR } from "./test-utils/show-year";

// Payouts set up in another tab while the editor is open here: the page reads the organiser again (the real
// useOrganiser and the real editor), and what's typed is never lost, whatever the answer.
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useParams: () => ({ eventId: "evt-1" }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getMyOrganiser = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  getMyOrganiser: (...args: unknown[]) => getMyOrganiser(...args),
  getPayoutAccount: vi.fn(() => new Promise(() => {})),
  uploadOrganiserLogo: vi.fn(),
  deleteOrganiserLogo: vi.fn(),
}));
vi.mock("@/lib/api/analytics", () => ({ getEventAnalytics: vi.fn(() => new Promise(() => {})) }));
const getMyEvent = vi.fn();
const updateEventDraft = vi.fn();
const publishEvent = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/events")>()),
  getMyEvent: (...args: unknown[]) => getMyEvent(...args),
  updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
  publishEvent: (...args: unknown[]) => publishEvent(...args),
}));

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
beforeEach(() => {
  stubMatchMedia();
  for (const fn of [getMyOrganiser, getMyEvent, updateEventDraft, publishEvent]) fn.mockReset();
  getMyEvent.mockResolvedValue(EVENT);
});
afterEach(() => {
  cleanup();
  unstubMatchMedia();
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

const organiser = (payoutsEnabled: boolean): OrganiserRecord => ({
  ownerUserId: "user-a",
  organiserId: "org-1",
  displayName: "Static Collective",
  contactEmail: "hello@static.example",
  description: "Gigs.",
  categories: ["live-music"],
  status: "approved",
  logoUrl: "/api/organisers/org-1/logo?v=1",
  payoutsEnabled,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

const signedIn = (page: ReactNode) =>
  render(
    <FakeAuthProvider
      value={fakeAuthValue({ status: "signed-in", userId: "user-a", email: "owner@example.com", getAccessToken: vi.fn().mockResolvedValue("token") })}
    >
      {page}
    </FakeAuthProvider>,
  );

/** The event open on its Manage page with payouts off, and a new title typed but not saved. */
async function openWithUnsavedTitle() {
  getMyOrganiser.mockResolvedValue(organiser(false));
  signedIn(<EditEventPageContent />);
  const title = await screen.findByLabelText("Title");
  fireEvent.change(title, { target: { value: "Neon Static, unsaved" } });
  return title;
}
const openPublish = () => {
  fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
  return within(screen.getByRole("dialog", { name: "Publish" }));
};
/** Back from another tab (jsdom's page is always visible). */
const showTab = () => fireEvent(document, new Event("visibilitychange"));

describe("Payouts set up elsewhere while the editor is open", () => {
  it("back on the tab: Publish… is offered, focused from the link that went, and the unsaved edit is kept", async () => {
    const title = await openWithUnsavedTitle();
    const panel = openPublish();
    const link = panel.getByRole("link", { name: "Set up payouts" });
    await waitFor(() => expect(getMyOrganiser).toHaveBeenCalledTimes(2));
    expect(panel.queryByRole("button", { name: "Publish…" })).toBeNull();
    link.focus();

    getMyOrganiser.mockResolvedValue(organiser(true));
    showTab();
    const publish = await panel.findByRole("button", { name: "Publish…" });
    await waitFor(() => expect(publish).toHaveFocus());
    expect(panel.getByText("Ready to publish.")).toBeInTheDocument();
    expect(panel.queryByRole("link", { name: "Set up payouts" })).toBeNull();
    // The same field, never remounted, with what was typed.
    expect(title).toBeInTheDocument();
    expect(title).toHaveValue("Neon Static, unsaved");
  });

  it("doesn't take focus from where it was moved while the check was on its way", async () => {
    await openWithUnsavedTitle();
    const panel = openPublish();
    await waitFor(() => expect(getMyOrganiser).toHaveBeenCalledTimes(2));
    let answer: (record: OrganiserRecord) => void = () => {};
    getMyOrganiser.mockReturnValue(new Promise<OrganiserRecord>((resolve) => (answer = resolve)));
    panel.getByRole("link", { name: "Set up payouts" }).focus();
    await waitFor(() => {
      showTab();
      expect(getMyOrganiser).toHaveBeenCalledTimes(3);
    });
    // The panel's own buttons act, so it has no Back to event (or Done): the ✕ closes it.
    expect(panel.queryByRole("button", { name: /^(Back to event|Done)$/ })).toBeNull();
    const close = panel.getByRole("button", { name: "Close" });
    close.focus();
    answer(organiser(true));
    await panel.findByRole("button", { name: "Publish…" });
    expect(close).toHaveFocus();
  });

  it("opening the Publish panel checks too, and shows what it knows meanwhile", async () => {
    const title = await openWithUnsavedTitle();
    let answer: (record: OrganiserRecord) => void = () => {};
    getMyOrganiser.mockReturnValue(new Promise<OrganiserRecord>((resolve) => (answer = resolve)));
    const panel = openPublish();
    expect(panel.getByRole("link", { name: "Set up payouts" })).toBeInTheDocument();
    await waitFor(() => expect(getMyOrganiser).toHaveBeenCalledTimes(2));
    // One check at a time.
    showTab();
    expect(getMyOrganiser).toHaveBeenCalledTimes(2);

    answer(organiser(true));
    expect(await panel.findByRole("button", { name: "Publish…" })).toBeInTheDocument();
    expect(title).toHaveValue("Neon Static, unsaved");
  });

  it.each([
    ["the API is down", new ApiError(503, "Unavailable.")],
    ["any other refusal", new ApiError(403, "No.")],
  ])("the check fails (%s): the edit is kept, Publish… is offered, and the API answers", async (_name, failure) => {
    const title = await openWithUnsavedTitle();
    getMyOrganiser.mockRejectedValue(failure);
    const panel = openPublish();
    const publish = await panel.findByRole("button", { name: "Publish…" });
    // Not known to be on: still asked for.
    expect(panel.getByRole("link", { name: "Set up payouts" })).toBeInTheDocument();
    expect(title).toBeInTheDocument();
    expect(title).toHaveValue("Neon Static, unsaved");

    const refusal = "Set up payouts before publishing an event with paid tickets.";
    updateEventDraft.mockResolvedValue({ ...EVENT, title: "Neon Static, unsaved" });
    publishEvent.mockRejectedValue(new ApiError(409, refusal, undefined, { error: refusal, code: PAYOUTS_REQUIRED_CODE }));
    fireEvent.click(publish);
    fireEvent.click(panel.getByRole("button", { name: "Publish now" }));
    const reason = await panel.findByRole("group", { name: refusal });
    await waitFor(() => expect(reason).toHaveFocus());
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ title: "Neon Static, unsaved" });
    expect(panel.getByRole("button", { name: "Publish…" })).toBeInTheDocument();
  });

  it("still off: nothing changes", async () => {
    await openWithUnsavedTitle();
    const panel = openPublish();
    await waitFor(() => expect(getMyOrganiser).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      showTab();
      expect(getMyOrganiser).toHaveBeenCalledTimes(3);
    });
    expect(panel.getByRole("link", { name: "Set up payouts" })).toBeInTheDocument();
    expect(panel.queryByRole("button", { name: "Publish…" })).toBeNull();
  });

  it("a new event's steps check when the tab is shown again, keeping what's typed", async () => {
    getMyOrganiser.mockResolvedValue(organiser(false));
    signedIn(<NewEventPageContent />);
    const name = await screen.findByLabelText("Event name");
    fireEvent.change(name, { target: { value: "Night Market" } });
    showStep(2);
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "25" } });
    showStep(3);
    expect(document.querySelector("[data-check='payouts']")).toHaveAttribute("data-state", "todo");

    getMyOrganiser.mockResolvedValue(organiser(true));
    showTab();
    await waitFor(() => expect(document.querySelector("[data-check='payouts']")).toHaveAttribute("data-state", "done"));
    expect(name).toHaveValue("Night Market");
  });
});
