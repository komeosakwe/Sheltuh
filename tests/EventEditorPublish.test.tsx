// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import { ApiError } from "@/lib/api/client";
import type { EventRecord, ModerationLogEntry, PublishEventConflictCode } from "@/lib/api/types";
import {
  apiReviewReason,
  PUBLISH_REVIEW_GENERAL,
  PUBLISH_REVIEW_REASON_TEXT,
  publishReviewReason,
  removedBefore,
} from "@/lib/organiser-events";
import { LOGO_SIGN_IN_IN_PLACE } from "@/components/dashboard/OrganiserLogoField";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { showStep } from "./test-utils/editorSteps";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";
import { LISTING_READY } from "./test-utils/listingReady";

// The suburb table, stubbed: these tests aren't about the suburb (tests/VenueSuburbField.test.tsx is).
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
// The venue's "Check the pin" map (these events have a confirmed pin: publishing needs one).
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

// The editor's own picture field (OrganiserLogoField): its upload, stood in for.
const uploadOrganiserLogo = vi.fn();
vi.mock("@/lib/api/organisers", () => ({
  uploadOrganiserLogo: (...args: unknown[]) => uploadOrganiserLogo(...args),
  deleteOrganiserLogo: vi.fn(),
}));
vi.mock("@/lib/image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image")>()),
  prepareEventImage: vi.fn(async () => new Blob(["shrunk"], { type: "image/jpeg" })),
}));

const updateEventDraft = vi.fn();
const publishEvent = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    // The real check: the editor tells the 409s apart with it.
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: vi.fn(),
    publishEvent: (...args: unknown[]) => publishEvent(...args),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  unstubMatchMedia();
});
beforeEach(() => {
  stubMatchMedia();
  updateEventDraft.mockReset();
  publishEvent.mockReset();
  updateEventDraft.mockImplementation(async () => ({ ...EVENT }));
  uploadOrganiserLogo.mockReset();
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() });
});

const EVENT: EventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "night-market",
  title: "Night Market",
  // What an organiser's publish needs (lib/listing-requirements.ts), About (the description) included.
  ...LISTING_READY,
  category: "live-music",
  venueName: "The Venue",
  venueAddress: "1 Test St",
  suburb: "Fitzroy",
  location: CONFIRMED_PIN_LOCATION,
  startsAt: "2027-03-06T09:00:00.000Z",
  endsAt: "2027-03-06T12:30:00.000Z",
  organiserName: "Test Org",
  ticketTypes: [{ id: "ga", name: "Entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 50 }],
  status: "draft",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-20T00:00:00.000Z",
};

const log = (...actions: ModerationLogEntry["action"][]): ModerationLogEntry[] =>
  actions.map((action, i) => ({ action, by: "sheltuh", at: `2026-10-2${i}T00:00:00.000Z` }));

const UNPUBLISHED: EventRecord = {
  ...EVENT,
  ticketingLocked: true,
  rejectionReason: "The photo isn't of this event.",
  moderationLog: log("submitted", "approved", "unpublished"),
};
const REJECTED: EventRecord = {
  ...EVENT,
  status: "rejected",
  rejectionReason: "Add the set times.",
  moderationLog: log("submitted", "rejected"),
};

function renderEditor(initial: EventRecord = EVENT, extra: { eventReviewRequired?: boolean; organiserHasLogo?: boolean } = {}) {
  const onSaved = vi.fn();
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor
        getToken={vi.fn().mockResolvedValue("token")}
        initial={initial}
        onSaved={onSaved}
        eventReviewRequired={extra.eventReviewRequired}
        organiserHasLogo={extra.organiserHasLogo}
      />
    </FakeAuthProvider>,
  );
  // Publish… is on the Publish step.
  showStep(3);
  return { onSaved };
}

const publishButton = () => screen.getByRole("button", { name: "Publish…" });

describe("removedBefore / publishReviewReason (lib/organiser-events.ts)", () => {
  it("the newest of approved/rejected/unpublished decides; other entries don't count", () => {
    expect(removedBefore(EVENT)).toBeNull();
    expect(removedBefore(REJECTED)).toBe("rejected_before");
    expect(removedBefore(UNPUBLISHED)).toBe("unpublished_before");
    expect(removedBefore({ status: "draft", moderationLog: log("rejected", "submitted", "approved", "edited") })).toBeNull();
    // Sent for review again after an unpublish: still the unpublish (a submission isn't a decision).
    expect(removedBefore({ status: "pending_review", moderationLog: log("approved", "unpublished", "submitted") })).toBe(
      "unpublished_before",
    );
  });

  it("apiReviewReason: the API's reviewReason as the organiser's (removed_before told apart by the log)", () => {
    expect(apiReviewReason(undefined, EVENT)).toBeNull();
    expect(apiReviewReason("not_a_reason", EVENT)).toBeNull();
    expect(apiReviewReason("first_paid_event", EVENT)).toBe("first_paid_event");
    expect(apiReviewReason("daily_limit", EVENT)).toBe("daily_limit");
    expect(apiReviewReason("unknown_ticket_site", EVENT)).toBe("ticket_site");
    expect(apiReviewReason("removed_before", { status: "pending_review", moderationLog: log("submitted", "rejected", "submitted") })).toBe(
      "rejected_before",
    );
    expect(apiReviewReason("removed_before", { status: "pending_review", moderationLog: [] })).toBe("unpublished_before");
  });

  it("then the organiser's switch, a seat map, and a ticket link on a site we don't know", () => {
    expect(publishReviewReason(EVENT, false)).toBeNull();
    expect(publishReviewReason(EVENT, true)).toBe("review_required");
    expect(publishReviewReason(UNPUBLISHED, true)).toBe("unpublished_before");
    expect(publishReviewReason({ ...EVENT, seating: { version: 1, seatCount: 40 } }, false)).toBe("seated");
    const external = { ...EVENT, ticketingMode: "external" as const, ticketTypes: [] };
    expect(publishReviewReason({ ...external, externalTicketUrl: "https://tickets.example.org/neon" }, false)).toBe(
      "ticket_site",
    );
    expect(publishReviewReason({ ...external, externalTicketUrl: "https://events.humanitix.com/neon" }, false)).toBeNull();
  });
});

describe("EventEditor — Publish… asks first", () => {
  it("says it goes live now, followers are emailed, and what can't be changed here after; Cancel is focused", async () => {
    renderEditor();
    fireEvent.click(publishButton());
    const question = screen.getByRole("group", { name: "Publish this event now?" });
    expect(question).toHaveTextContent("goes live straight away, unless Sheltüh needs to check it first.");
    expect(question).toHaveTextContent("Your followers are emailed about it. Emails can’t be unsent.");
    expect(question).toHaveTextContent(
      "You can still edit the description and a few other details. To change its name, photo, date, venue, prices or refunds, you’d contact Sheltüh.",
    );
    await waitFor(() => expect(within(question).getByRole("button", { name: "Cancel" })).toHaveFocus());
    // The confirm button is described by what happens.
    expect(within(question).getByRole("button", { name: "Publish now" })).toHaveAccessibleDescription(
      /goes live straight away/,
    );
    expect(screen.queryByRole("button", { name: "Publish…" })).toBeNull();
    expect(publishEvent).not.toHaveBeenCalled();
    expect(updateEventDraft).not.toHaveBeenCalled();
  });

  it("Cancel, or Escape, closes it and puts focus back on Publish…", async () => {
    renderEditor();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(publishButton()).toHaveFocus());

    fireEvent.click(publishButton());
    await waitFor(() => expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus());
    fireEvent.keyDown(screen.getByRole("button", { name: "Cancel" }), { key: "Escape" });
    await waitFor(() => expect(publishButton()).toHaveFocus());
    expect(screen.queryByRole("group", { name: "Publish this event now?" })).toBeNull();
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it.each([
    ["their events are reviewed", EVENT, true, PUBLISH_REVIEW_REASON_TEXT.review_required],
    ["a seat map", { ...EVENT, seating: { version: 1, seatCount: 40 } }, false, PUBLISH_REVIEW_REASON_TEXT.seated],
    [
      "a ticket site we don't know",
      { ...EVENT, ticketingMode: "external" as const, ticketTypes: [], externalTicketUrl: "https://tickets.example.org/neon" },
      false,
      PUBLISH_REVIEW_REASON_TEXT.ticket_site,
    ],
  ])("known to go to review (%s): the question says so and why, and its button says Send for review", (_name, initial, reviewed, text) => {
    renderEditor(initial, { eventReviewRequired: reviewed });
    fireEvent.click(publishButton());
    const question = screen.getByRole("group", { name: "Send this event for review?" });
    expect(question).toHaveTextContent(text);
    expect(question).toHaveTextContent("It goes live once it’s approved, and your followers are emailed then.");
    expect(within(question).getByRole("button", { name: "Send for review" })).toBeInTheDocument();
  });
});

describe("EventEditor — what publishing did", () => {
  it("published: says it's live, links to its page, and is focused in place of the form", async () => {
    publishEvent.mockResolvedValue({ ...EVENT, status: "published" });
    const { onSaved } = renderEditor();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));

    const outcome = await screen.findByRole("group", { name: "Published" });
    await waitFor(() => expect(outcome).toHaveFocus());
    expect(outcome).toHaveAccessibleDescription("It’s live on Sheltüh now, and your followers are being emailed about it.");
    expect(within(outcome).getByRole("link", { name: "View your event page" })).toHaveAttribute("href", "/events/night-market");
    // The form is locked here (no Save changes on this page), so it says so.
    expect(outcome).toHaveTextContent("It can’t be edited here now. To change something, contact Sheltüh.");
    expect(within(outcome).getByRole("link", { name: "contact Sheltüh" })).toHaveAttribute(
      "href",
      expect.stringMatching(/^mailto:/),
    );
    expect(screen.queryByLabelText("Event name")).toBeNull();
    expect(publishEvent).toHaveBeenCalledWith("evt-1", expect.any(Function));
    expect(onSaved).toHaveBeenLastCalledWith(expect.objectContaining({ status: "published" }));
    // docs/design/motion.md, "Event is live": the dots join by the heading, and its card rises below, inert.
    expect(outcome.querySelector("[data-publish-dots]")).toHaveClass("dots-join");
    const preview = outcome.querySelector("[data-publish-preview]");
    expect(preview).toHaveClass("rise");
    expect(preview?.querySelector("[inert]")).toHaveTextContent("Night Market");
    expect(preview?.tagName).toBe("FIGURE");
    expect(preview?.querySelector("figcaption")).toHaveTextContent("How it looks in listings");
    // The way to the page comes first, before the picture of the listing.
    const link = within(outcome).getByRole("link", { name: "View your event page" });
    expect(link.compareDocumentPosition(preview as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sent for review with no reason known here (the daily limit): the general reason", async () => {
    publishEvent.mockResolvedValue({ ...EVENT, status: "pending_review", moderationLog: log("submitted") });
    renderEditor();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));

    const outcome = await screen.findByRole("group", { name: "Sent for review" });
    await waitFor(() => expect(outcome).toHaveFocus());
    expect(outcome).toHaveAccessibleDescription(PUBLISH_REVIEW_GENERAL);
    expect(outcome).toHaveTextContent("You can’t edit it while it’s waiting.");
    expect(within(outcome).queryByRole("link")).toBeNull();
    // Not live yet: no dots joining, no card.
    expect(outcome.querySelector("[data-publish-dots]")).toBeNull();
    expect(outcome.querySelector("[data-publish-preview]")).toBeNull();
  });

  it.each([
    ["first_paid_event", PUBLISH_REVIEW_REASON_TEXT.first_paid_event],
    ["daily_limit", PUBLISH_REVIEW_REASON_TEXT.daily_limit],
    ["unknown_ticket_site", PUBLISH_REVIEW_REASON_TEXT.ticket_site],
    ["review_required", PUBLISH_REVIEW_REASON_TEXT.review_required],
    ["seated", PUBLISH_REVIEW_REASON_TEXT.seated],
    ["removed_before", PUBLISH_REVIEW_REASON_TEXT.unpublished_before],
    ["something_new", PUBLISH_REVIEW_GENERAL],
  ])("sent for review with the API's reviewReason %s: says that reason", async (reviewReason, text) => {
    publishEvent.mockResolvedValue({ ...EVENT, status: "pending_review", reviewReason });
    renderEditor();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    const outcome = await screen.findByRole("group", { name: "Sent for review" });
    expect(outcome).toHaveAccessibleDescription(text);
  });

  it("the first paid event's reason says paid events publish straight away after it", () => {
    expect(PUBLISH_REVIEW_REASON_TEXT.first_paid_event).toBe(
      "Your first paid event is checked by Sheltüh before it goes live. After that, your paid events publish straight away.",
    );
  });

  it("sent for review for a seat map: says why", async () => {
    const seated = { ...EVENT, seating: { version: 1, seatCount: 40 } };
    updateEventDraft.mockResolvedValue(seated);
    publishEvent.mockResolvedValue({ ...seated, status: "pending_review" });
    renderEditor(seated);
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
    const outcome = await screen.findByRole("group", { name: "Sent for review" });
    expect(outcome).toHaveAccessibleDescription(PUBLISH_REVIEW_REASON_TEXT.seated);
  });

  it("their switch was turned off meanwhile: whatever the question said, it says what really happened", async () => {
    publishEvent.mockResolvedValue({ ...EVENT, status: "published" });
    renderEditor(EVENT, { eventReviewRequired: true });
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
    expect(await screen.findByRole("group", { name: "Published" })).toBeInTheDocument();
  });
});

describe("EventEditor — rejected or unpublished before: Send for review", () => {
  it("a rejected event shows the reviewer's note, and Send for review sends it straight away (no question)", async () => {
    updateEventDraft.mockResolvedValue(REJECTED);
    publishEvent.mockResolvedValue({ ...REJECTED, status: "pending_review", rejectionReason: undefined, moderationLog: log("submitted", "rejected", "submitted") });
    renderEditor(REJECTED);
    expect(screen.getByText("Not approved — reviewer note:")).toBeInTheDocument();
    expect(screen.getByText("Add the set times.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Publish…" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
    const outcome = await screen.findByRole("group", { name: "Sent for review" });
    expect(outcome).toHaveAccessibleDescription(PUBLISH_REVIEW_REASON_TEXT.rejected_before);
    expect(updateEventDraft.mock.invocationCallOrder[0]).toBeLessThan(publishEvent.mock.invocationCallOrder[0]);
  });

  it("an unpublished draft shows Sheltüh's note and that it'll be checked again", async () => {
    updateEventDraft.mockResolvedValue(UNPUBLISHED);
    publishEvent.mockResolvedValue({
      ...UNPUBLISHED,
      status: "pending_review",
      rejectionReason: undefined,
      moderationLog: log("submitted", "approved", "unpublished", "submitted"),
    });
    renderEditor(UNPUBLISHED);
    expect(screen.getByText("Taken off Sheltüh — note from Sheltüh:")).toBeInTheDocument();
    expect(screen.getByText("The photo isn't of this event.")).toBeInTheDocument();
    expect(screen.getByText(/When you send it for review again, a person at Sheltüh checks it/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
    const outcome = await screen.findByRole("group", { name: "Sent for review" });
    expect(outcome).toHaveAccessibleDescription(PUBLISH_REVIEW_REASON_TEXT.unpublished_before);
  });

  it("a draft that was never removed has no note", () => {
    renderEditor();
    expect(screen.queryByText(/note from Sheltüh|reviewer note/)).toBeNull();
  });
});

describe("EventEditor — a publish refused (409)", () => {
  const conflict = (code: PublishEventConflictCode) => new ApiError(409, `Server says ${code}.`, undefined, { error: "x", code });

  it.each([
    ["event_ended", "This event has already ended, so it can’t be published.", false],
    ["in_review", "This event is already waiting for review", true],
    ["event_changed", "This event’s ticket link changed while it was being published. Your changes were saved", true],
    // location_required focuses the venue instead: tests/EventEditorLocation.test.tsx.
  ] as const)("%s: says why, focused, the question closed (and offers a reload when that's the way on)", async (code, text, reload) => {
    publishEvent.mockRejectedValue(conflict(code));
    const { onSaved } = renderEditor();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));

    const refusal = await screen.findByRole("group", { name: new RegExp(`^${text}`) });
    await waitFor(() => expect(refusal).toHaveFocus());
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
    expect(screen.getByRole("button", { name: "Publish…" })).toBeInTheDocument();
    expect(within(refusal).queryByRole("button", { name: "Reload page" }) !== null).toBe(reload);
    // Not shown twice (the focus move reads it), and the form is kept.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Event name")).toHaveValue("Night Market");
    expect(onSaved).not.toHaveBeenCalledWith(expect.objectContaining({ status: "published" }));
  });

  it("trying again clears the refusal", async () => {
    publishEvent.mockRejectedValueOnce(conflict("event_ended")).mockResolvedValueOnce({ ...EVENT, status: "published" });
    renderEditor();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await screen.findByRole("group", { name: /already ended/ });
    fireEvent.click(publishButton());
    expect(screen.queryByRole("group", { name: /already ended/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    expect(await screen.findByRole("group", { name: "Published" })).toBeInTheDocument();
  });

  it("anything else (a network failure) is an alert, and the question stays open to try again", async () => {
    publishEvent.mockRejectedValue(new Error("Couldn't reach Sheltüh."));
    renderEditor();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't reach Sheltüh.");
    expect(screen.getByRole("button", { name: "Publish now" })).not.toHaveAttribute("aria-disabled");
  });
});

describe("EventEditor — publishing needs a profile picture", () => {
  const LOGO_TEXT = /^Add a profile picture before you publish or submit\./;

  const picker = () => screen.getByLabelText(/^Profile picture or logo/, { selector: "input" });

  function expectLogoRefusal(refusal: HTMLElement) {
    // Added in place, never by leaving the editor (no autosave: an unsaved event would be lost).
    expect(screen.queryByRole("link", { name: /profile picture/i })).toBeNull();
    expect(document.querySelector("a[href='/dashboard/profile#logo']")).toBeNull();
    // The picture field, right after the refusal (and only there: its ids are fixed), its picker next in tab order.
    const field = document.querySelectorAll("[data-editor-picture]");
    expect(field).toHaveLength(1);
    expect(refusal.nextElementSibling).toBe(field[0]);
    // Then Publish…, under the field (the refusal above it).
    expect(field[0].nextElementSibling).toBe(publishButton());
    expect(picker()).toHaveAttribute("type", "file");
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
    expect(screen.getByRole("button", { name: "Publish…" })).toBeInTheDocument();
    // The Check it row says it too; its button goes to the same picker.
    const row = document.querySelector<HTMLElement>("[data-check='picture']")!;
    expect(row).toHaveAttribute("data-state", "todo");
    fireEvent.click(within(row).getByRole("button", { name: "Add picture: Profile picture" }));
    expect(picker()).toHaveFocus();
  }

  it("known to have none: Publish… says so, focused, with the picture field to add one; nothing is saved or sent", async () => {
    renderEditor(EVENT, { organiserHasLogo: false });
    fireEvent.click(publishButton());
    const refusal = await screen.findByRole("group", { name: LOGO_TEXT });
    await waitFor(() => expect(refusal).toHaveFocus());
    expectLogoRefusal(refusal);
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("refused by the API (400 logo_required: the page didn't know): the same refusal, and the row to fix", async () => {
    publishEvent.mockRejectedValue(
      new ApiError(400, "Add a profile picture before publishing.", { logo: "Add a profile picture before publishing." }, {
        error: "Add a profile picture before publishing.",
        code: "logo_required",
      }),
    );
    const { onSaved } = renderEditor();
    expect(document.querySelector("[data-check='picture']")).toBeNull();
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    const refusal = await screen.findByRole("group", { name: LOGO_TEXT });
    await waitFor(() => expect(refusal).toHaveFocus());
    expectLogoRefusal(refusal);
    // Said once (the focus move reads it), never as an alert too; the form is kept.
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Event name")).toHaveValue("Night Market");
    expect(onSaved).not.toHaveBeenCalledWith(expect.objectContaining({ status: "published" }));
    // Pressed again, it's refused here without asking the API.
    publishEvent.mockClear();
    fireEvent.click(publishButton());
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();
    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("adding the picture in place keeps the unsaved edits: the refusal goes, the row's done, and Publish… asks as usual", async () => {
    const LOGO = "/api/organisers/org-1/logo?v=2";
    uploadOrganiserLogo.mockResolvedValue({ organiserId: "org-1", status: "approved", displayName: "Test Org", logoUrl: LOGO });
    renderEditor(EVENT, { organiserHasLogo: false });
    // An edit not saved yet (the editor has no autosave).
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Night Market (late)" } });
    fireEvent.click(publishButton());
    const refusal = await screen.findByRole("group", { name: LOGO_TEXT });

    fireEvent.change(picker(), { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
    expect(await screen.findByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", LOGO);
    expect(uploadOrganiserLogo).toHaveBeenCalledTimes(1);
    // Still in the editor, the edit kept, nothing saved.
    expect(screen.getByLabelText("Event name")).toHaveValue("Night Market (late)");
    expect(updateEventDraft).not.toHaveBeenCalled();
    // The refusal has gone; the field stays (its status is read, focus isn't dropped), and the row is done.
    expect(refusal).not.toBeInTheDocument();
    const field = document.querySelectorAll<HTMLElement>("[data-editor-picture]");
    expect(field).toHaveLength(1);
    expect(within(field[0]).getByRole("status")).toHaveTextContent("Profile picture saved. You can publish now.");
    const row = document.querySelector<HTMLElement>("[data-check='picture']")!;
    expect(row).toHaveAttribute("data-state", "done");
    expect(row).toHaveTextContent("Added");
    expect(document.getElementById("edit-bar-note")).not.toHaveTextContent(/to fix/);

    // Publishing goes ahead, with the edit.
    publishEvent.mockResolvedValue({ ...EVENT, title: "Night Market (late)", status: "published" });
    updateEventDraft.mockImplementation(async (_id: string, input: { title: string }) => ({ ...EVENT, title: input.title }));
    fireEvent.click(publishButton());
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.lastCall?.[1]).toEqual(expect.objectContaining({ title: "Night Market (late)" }));
  });

  it("Publish… pressed mid-upload: not refused, the field isn't reset, and the row and field agree once it's saved", async () => {
    const LOGO = "/api/organisers/org-1/logo?v=4";
    let resolve: (record: unknown) => void = () => {};
    uploadOrganiserLogo.mockReturnValue(new Promise((r) => (resolve = r)));
    renderEditor(EVENT, { organiserHasLogo: false });
    fireEvent.click(publishButton());
    await screen.findByRole("group", { name: LOGO_TEXT });
    const field = document.querySelector<HTMLElement>("[data-editor-picture]")!;

    fireEvent.change(picker(), { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
    expect(await within(field).findByRole("img", { name: "Your new profile picture, uploading" })).toBeInTheDocument();
    // Publish… again, while it uploads: the question opens (the picture is on its way), nothing is refused.
    fireEvent.click(publishButton());
    expect(screen.getByRole("button", { name: "Publish now" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: LOGO_TEXT })).toBeNull();
    // The same field, still uploading: never moved, so never reset.
    expect(document.querySelector("[data-editor-picture]")).toBe(field);
    expect(within(field).getByRole("img", { name: "Your new profile picture, uploading" })).toBeInTheDocument();
    expect(within(field).getByRole("status")).toHaveTextContent("Uploading your picture…");

    await act(async () => resolve({ organiserId: "org-1", status: "approved", displayName: "Test Org", logoUrl: LOGO }));
    expect(document.querySelector("[data-editor-picture]")).toBe(field);
    expect(within(field).getByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", LOGO);
    expect(within(field).getByRole("status")).toHaveTextContent("Profile picture saved. You can publish now.");
    expect(document.querySelector("[data-check='picture']")).toHaveAttribute("data-state", "done");
  });

  it("an expired session in the field: the editor's own sign-in (the event kept), never a link away", async () => {
    uploadOrganiserLogo.mockRejectedValue(new SessionExpiredError());
    renderEditor(EVENT, { organiserHasLogo: false });
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Kept" } });
    fireEvent.change(picker(), { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
    const field = document.querySelector<HTMLElement>("[data-editor-picture]")!;
    // The field's note points to the editor's sign-in (whose alert says it: the note isn't a second alert).
    expect(await within(field).findByText(LOGO_SIGN_IN_IN_PLACE)).toBeInTheDocument();
    expect(within(field).queryByRole("alert")).toBeNull();
    expect(within(field).queryByRole("link")).toBeNull();
    // The editor's sign-in form, for this draft's account.
    await waitFor(() => expect(screen.getByLabelText("Email")).toHaveValue("owner@example.com"));
    expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
    expect(screen.getByLabelText("Event name")).toHaveValue("Kept");
  });

  it("the page learns of the new picture (announceOrganiserChange → organiserHasLogo): the same, done", async () => {
    uploadOrganiserLogo.mockResolvedValue({ organiserId: "org-1", status: "approved", displayName: "Test Org", logoUrl: "/l?v=3" });
    const tree = (hasLogo: boolean) => (
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={EVENT} onSaved={vi.fn()} organiserHasLogo={hasLogo} />
      </FakeAuthProvider>
    );
    const view = render(tree(false));
    showStep(3);
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Kept" } });
    fireEvent.change(picker(), { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
    await screen.findByRole("img", { name: "Your profile picture" });
    // As the page re-renders it once useOrganiser has the new record.
    view.rerender(tree(true));
    expect(screen.getByLabelText("Event name")).toHaveValue("Kept");
    expect(document.querySelector("[data-check='picture']")).toHaveAttribute("data-state", "done");
    fireEvent.click(publishButton());
    expect(screen.getByRole("button", { name: "Publish now" })).toBeInTheDocument();
  });
});

describe("EventEditor — What happens next (step 3)", () => {
  const box = () => document.querySelector("[data-what-happens-next]");
  function renderNew(eventReviewRequired: boolean) {
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} onSaved={vi.fn()} eventReviewRequired={eventReviewRequired} />
      </FakeAuthProvider>,
    );
  }

  it("an organiser whose events go live themselves: no review promised, only that some are checked", () => {
    renderNew(false);
    showStep(3);
    expect(box()).toHaveTextContent("Most events go live straight away. If we need to check yours, it usually takes 1 business day.");
    expect(box()).not.toHaveTextContent("The Sheltüh team checks it");
  });

  it("with paid tickets, says a first paid event is always checked", () => {
    renderNew(false);
    showStep(2);
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "25" } });
    showStep(3);
    expect(box()).toHaveTextContent("Your first paid event is always checked, usually within 1 business day.");
  });

  it("an organiser whose events are checked first: what the review does", () => {
    renderNew(true);
    showStep(3);
    expect(box()).toHaveTextContent("2. The Sheltüh team checks it, usually within 1 business day.");
    expect(box()).not.toHaveTextContent("straight away");
  });

  it("an event with seats, or sent back before, goes to review too", () => {
    renderEditor({ ...EVENT, seating: { version: 1, seatCount: 40 } });
    expect(box()).toHaveTextContent("The Sheltüh team checks it");
    cleanup();
    renderEditor(REJECTED);
    expect(box()).toHaveTextContent("The Sheltüh team checks it");
  });
});
