// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import { LISTING_FIELD_LATER_NOTE, LISTING_FIELDS_LATER_ERROR } from "@/components/dashboard/editor/ListingFields";
import { ApiError } from "@/lib/api/client";
import type { AdminEventRecord, EventRecord } from "@/lib/api/types";
import {
  aboutTooShortMessage,
  ACCESS_DETAILS_REQUIRED,
  AGE_LIMIT_REQUIRED,
  LISTING_INCOMPLETE,
  LISTING_INCOMPLETE_CODE,
  SUMMARY_REQUIRED,
} from "@/lib/listing-requirements";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { currentStep, showStep } from "./test-utils/editorSteps";
import { ABOUT_100_WORDS, LISTING_READY } from "./test-utils/listingReady";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";

// The editor's listing fields (components/dashboard/editor/ListingFields.tsx) and what an organiser's publish needs
// (lib/listing-requirements.ts): the summary, access details, About of 100 words and the age limit. The API's own
// refusal: tests/server/listing-requirements.test.ts.

vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const updateEventDraft = vi.fn();
const createEventDraft = vi.fn();
const publishEvent = vi.fn();
const updateLiveEvent = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: (...args: unknown[]) => createEventDraft(...args),
    publishEvent: (...args: unknown[]) => publishEvent(...args),
    updateLiveEvent: (...args: unknown[]) => updateLiveEvent(...args),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

const adminUpdateEvent = vi.fn();
vi.mock("@/lib/api/admin", () => ({
  adminListOrganisers: vi.fn(),
  adminCreateOrganiser: vi.fn(),
  adminCreateEvent: vi.fn(),
  adminUpdateEvent: (...args: unknown[]) => adminUpdateEvent(...args),
  adminUploadEventImage: vi.fn(),
  adminDeleteEventImage: vi.fn(),
}));

// jsdom has no modal dialogs: the Manage page's panels are given what a browser does.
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
  for (const fn of [updateEventDraft, createEventDraft, publishEvent, updateLiveEvent, adminUpdateEvent]) fn.mockReset();
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() });
});

/** A free draft, its pin confirmed, with none of the listing fields. */
const DRAFT: EventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "night-market",
  title: "Night Market",
  description: "Stalls and music.",
  category: "pop-up",
  venueName: "The Venue",
  venueAddress: "1 Test St",
  suburb: "Fitzroy",
  location: CONFIRMED_PIN_LOCATION,
  startsAt: "2027-03-06T09:00:00.000Z",
  endsAt: "2027-03-06T12:30:00.000Z",
  organiserName: "Test Org",
  ticketTypes: [{ id: "ga", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 50 }],
  ticketingMode: "sheltuh",
  status: "draft",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-20T00:00:00.000Z",
};

function renderEditor(initial: EventRecord = DRAFT, layout: "steps" | "manage" = "steps") {
  const onSaved = vi.fn();
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={initial} onSaved={onSaved} payoutsEnabled layout={layout} />
    </FakeAuthProvider>,
  );
  return onSaved;
}

const summary = () => screen.getByLabelText("Summary") as HTMLInputElement;
const accessDetails = () => screen.getByLabelText("Access details") as HTMLTextAreaElement;
const ageLimit = () => screen.getByLabelText("Age limit") as HTMLSelectElement;
const errorSummary = () => document.querySelector<HTMLElement>("[data-error-summary]");

describe("the fields", () => {
  it("are on the Event page step: Summary in Basics, the age limit and access details in Good to know, each with its hint", () => {
    renderEditor();
    expect(summary()).toHaveAccessibleDescription("One line that sums up your event. No links. Needed to publish.");
    expect(accessDetails()).toHaveAccessibleDescription(
      "For example: step-free entry, accessible toilet, stairs to the stage. No links. Needed to publish.",
    );
    expect(screen.getByLabelText("Description")).toHaveAccessibleDescription(/At least 100 words to publish\./);
    expect([...ageLimit().options].map((o) => o.text)).toEqual(["Not set", "All ages", "15+", "16+", "18+"]);
    const goodToKnow = screen.getByRole("heading", { name: "Good to know" }).closest("section") as HTMLElement;
    expect(goodToKnow).toContainElement(ageLimit());
    expect(goodToKnow).toContainElement(accessDetails());
    // An organiser's photo: at least 720 px wide, said before they pick one.
    expect(screen.getByText(/Landscape works best, at least 720 px wide\./)).toBeInTheDocument();
  });

  it("count characters as the limits do, and About's words", () => {
    renderEditor();
    fireEvent.change(summary(), { target: { value: "  Four   bands " } });
    expect(document.querySelector("[data-count='summary']")).toHaveTextContent(/^10\/100/);
    fireEvent.change(accessDetails(), { target: { value: "Ramp\nLift" } });
    expect(document.querySelector("[data-count='accessDetails']")).toHaveTextContent(/^9\/300/);
    expect(document.querySelector("[data-count='description']")).toHaveTextContent("3/100 words");
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: ABOUT_100_WORDS } });
    expect(document.querySelector("[data-count='description']")).toHaveTextContent(/^\d{3} words$/);
  });

  it("a draft's save sends them cleaned (blank clears), and the age limit", async () => {
    updateEventDraft.mockResolvedValue({ ...DRAFT });
    renderEditor();
    fireEvent.change(summary(), { target: { value: "  Forty   makers,  six kitchens.  " } });
    fireEvent.change(ageLimit(), { target: { value: "16_plus" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({
      summary: "Forty makers, six kitchens.",
      accessDetails: null,
      ageRestriction: "16_plus",
    });
  });

  it("a summary that's too long or has a link isn't sent: said by the field and in the summary", async () => {
    renderEditor();
    fireEvent.change(summary(), { target: { value: "x".repeat(101) } });
    fireEvent.change(accessDetails(), { target: { value: "Map at sheltuh.com/map" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(summary()).toHaveFocus());
    expect(summary()).toHaveAttribute("aria-invalid", "true");
    expect(summary()).toHaveAccessibleDescription(/The summary must be 100 characters or fewer\.$/);
    expect(accessDetails()).toHaveAccessibleDescription(/The access details can't include links or web addresses\.$/);
    expect(within(errorSummary()!).getByRole("button", { name: "Summary: The summary must be 100 characters or fewer." })).toBeInTheDocument();
    expect(updateEventDraft).not.toHaveBeenCalled();
  });
});

describe("publishing needs them (an organiser's)", () => {
  it("Publish now with them missing: each said by its field and in the summary, the first focused, nothing sent", async () => {
    renderEditor();
    showStep(3);
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(summary()).toHaveFocus());
    expect(currentStep()).toBe(1);
    expect(summary()).toHaveAccessibleDescription(new RegExp(`${SUMMARY_REQUIRED}$`));
    expect(screen.getByLabelText("Description")).toHaveAccessibleDescription(new RegExp(`${aboutTooShortMessage(3).replace(/[()]/g, "\\$&")}$`));
    expect(ageLimit()).toHaveAccessibleDescription(AGE_LIMIT_REQUIRED);
    expect(accessDetails()).toHaveAccessibleDescription(new RegExp(`${ACCESS_DETAILS_REQUIRED}$`));
    const listed = within(errorSummary()!).getAllByRole("button").map((b) => b.textContent);
    expect(listed).toEqual([
      `Summary: ${SUMMARY_REQUIRED}`,
      `Description: ${aboutTooShortMessage(3)}`,
      `Age: ${AGE_LIMIT_REQUIRED}`,
      `Access details: ${ACCESS_DETAILS_REQUIRED}`,
    ]);
    expect(screen.getByText("Not published yet: 4 details are missing. The first one is focused.")).toBeInTheDocument();
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(publishEvent).not.toHaveBeenCalled();

    // Filled in: each error goes as it's fixed, and Publish now goes through.
    fireEvent.change(summary(), { target: { value: LISTING_READY.summary } });
    expect(summary()).not.toHaveAttribute("aria-invalid");
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: ABOUT_100_WORDS } });
    fireEvent.change(ageLimit(), { target: { value: "all_ages" } });
    fireEvent.change(accessDetails(), { target: { value: LISTING_READY.accessDetails } });
    expect(errorSummary()).toBeNull();
    updateEventDraft.mockResolvedValue({ ...DRAFT, ...LISTING_READY });
    publishEvent.mockResolvedValue({ ...DRAFT, ...LISTING_READY, status: "published" });
    showStep(3);
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1]).toMatchObject({ ...LISTING_READY });
  });

  it("a new event's Submit for review: a Good to know row to fix, and the fields said before anything is sent", async () => {
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} onSaved={vi.fn()} payoutsEnabled />
      </FakeAuthProvider>,
    );
    showStep(3);
    const row = document.querySelector<HTMLElement>("[data-check='good-to-know']")!;
    expect(row).toHaveAttribute("data-state", "todo");
    expect(row).toHaveTextContent(AGE_LIMIT_REQUIRED);
    fireEvent.click(within(row).getByRole("button", { name: "Fix: Good to know" }));
    expect(ageLimit()).toHaveFocus();
    showStep(3);
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    // The form's own first (the title), with what publishing needs listed too.
    const listed = within(errorSummary()!).getAllByRole("button").map((b) => b.textContent);
    expect(listed).toEqual(expect.arrayContaining([`Summary: ${SUMMARY_REQUIRED}`, `Access details: ${ACCESS_DETAILS_REQUIRED}`]));
    expect(createEventDraft).not.toHaveBeenCalled();
  });

  it("the API's refusal (400 listing_incomplete) is said by the fields it names", async () => {
    updateEventDraft.mockResolvedValue({ ...DRAFT, ...LISTING_READY });
    publishEvent.mockRejectedValue(
      new ApiError(400, LISTING_INCOMPLETE, { accessDetails: ACCESS_DETAILS_REQUIRED }, { code: LISTING_INCOMPLETE_CODE }),
    );
    renderEditor({ ...DRAFT, ...LISTING_READY });
    showStep(3);
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(accessDetails()).toHaveFocus());
    expect(accessDetails()).toHaveAccessibleDescription(new RegExp(`${ACCESS_DETAILS_REQUIRED}$`));
    expect(screen.getByRole("alert")).toHaveTextContent(LISTING_INCOMPLETE);
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
  });

  it("the Manage page's Publish panel lists each one with the way to it", () => {
    renderEditor(DRAFT, "manage");
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    const keys = [...document.querySelectorAll("[data-publish-checklist] [data-check]")].map((row) => row.getAttribute("data-check"));
    expect(keys).toEqual(["summary", "description", "access", "age"]);
    const panel = within(screen.getByRole("dialog", { name: "Publish" }));
    fireEvent.click(panel.getByRole("button", { name: `Go to Summary: ${SUMMARY_REQUIRED}` }));
    expect(summary()).toHaveFocus();
  });

  it("a live event's Save changes never asks for them, and sends them as on screen", async () => {
    const live: EventRecord = { ...DRAFT, status: "published", moderationLog: [{ action: "approved", by: "organiser", at: "2026-10-21T00:00:00.000Z" }] };
    updateLiveEvent.mockResolvedValue({ ...live, summary: "New line." });
    renderEditor(live, "manage");
    fireEvent.change(summary(), { target: { value: "New line." } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateLiveEvent).toHaveBeenCalledTimes(1));
    expect(updateLiveEvent.mock.calls[0][1]).toMatchObject({ summary: "New line.", accessDetails: null });
    expect(screen.queryByText(/100 words to publish/)).toBeNull();
  });
});

describe("before the database can store them (503 listing_fields_unavailable)", () => {
  it("says nothing was saved, keeps what was typed, and the next save leaves them out", async () => {
    updateEventDraft.mockRejectedValueOnce(
      new ApiError(503, "The summary, access details and postcode can't be saved yet.", { summary: "Not yet." }, { code: "listing_fields_unavailable" }),
    );
    updateEventDraft.mockResolvedValueOnce({ ...DRAFT });
    renderEditor();
    fireEvent.change(summary(), { target: { value: "Forty makers." } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(LISTING_FIELDS_LATER_ERROR));
    expect(summary()).toHaveValue("Forty makers.");
    expect(summary()).toHaveFocus();
    expect(summary()).toHaveAccessibleDescription(new RegExp(LISTING_FIELD_LATER_NOTE.replace(/[.’]/g, ".")));
    expect(summary()).not.toHaveAttribute("aria-invalid");

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(2));
    const second = updateEventDraft.mock.calls[1][1];
    expect(second).not.toHaveProperty("summary");
    expect(second).not.toHaveProperty("accessDetails");
    expect(summary()).toHaveValue("Forty makers.");
  });

  it("publishing then needs only About and the age limit", async () => {
    updateEventDraft.mockRejectedValueOnce(new ApiError(503, "Not yet.", undefined, { code: "listing_fields_unavailable" }));
    renderEditor({ ...DRAFT, description: ABOUT_100_WORDS, ageRestriction: "18_plus" });
    fireEvent.change(summary(), { target: { value: "Forty makers." } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(LISTING_FIELDS_LATER_ERROR));
    updateEventDraft.mockResolvedValue({ ...DRAFT });
    publishEvent.mockResolvedValue({ ...DRAFT, status: "published" });
    showStep(3);
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(1));
  });
});

describe("an admin's editor", () => {
  it("has the fields, never needs them to publish, and takes a photo of any width", async () => {
    const record: AdminEventRecord = { ...DRAFT, organiserPlatformManaged: false } as AdminEventRecord;
    adminUpdateEvent.mockResolvedValue({ ...record, status: "published" });
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "admin@sheltuh.example", isAdmin: true })}>
        <EventEditor mode="admin" getToken={vi.fn().mockResolvedValue("token")} initial={record} onSaved={vi.fn()} />
      </FakeAuthProvider>,
    );
    expect(summary()).toHaveAccessibleDescription("One line that sums up your event. No links.");
    expect(screen.getByText(/^Landscape works best\./)).toBeInTheDocument();
    expect(screen.queryByText(/at least 720 px/)).toBeNull();
    showStep(3);
    fireEvent.click(screen.getByLabelText("Publish when saved"));
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(adminUpdateEvent).toHaveBeenCalledTimes(1));
    expect(adminUpdateEvent.mock.calls[0][1]).toMatchObject({ publish: true, summary: null, accessDetails: null, ageRestriction: null });
  });
});
