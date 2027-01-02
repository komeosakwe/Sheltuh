// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { draftErrors, errorFieldLabel, stepOfControlId, stepOfErrorKey, type DraftCheckInput } from "@/components/dashboard/editor/draft";
import EventEditor, { PICTURE_SUBMIT_ERROR, PICTURE_UPLOADING_TEXT } from "@/components/dashboard/EventEditor";
import type { EventRecord } from "@/lib/api/types";
import { currentStep, showStep } from "./test-utils/editorSteps";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";
import { fillListingFields, LISTING_READY } from "./test-utils/listingReady";
import { SHOW_YEAR } from "./test-utils/show-year";

/**
 * The event editor's steps (docs/design/event-editor.md §5): one form shown in three views, a grouped error
 * summary, the "Before you publish" checklist, ticket descriptions, and the live preview's sheet.
 */
vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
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
const createEventDraft = vi.fn();
vi.mock("@/lib/api/events", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/events")>();
  return {
    isPayoutsRequiredError: actual.isPayoutsRequiredError,
    isRefundPolicyTightenedError: actual.isRefundPolicyTightenedError,
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: (...args: unknown[]) => createEventDraft(...args),
    publishEvent: vi.fn(),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

// jsdom has no modal dialogs: give <dialog> what a browser would (the preview's sheet).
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
  updateEventDraft.mockReset();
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
  startsAt: `${SHOW_YEAR}-03-06T09:00:00.000Z`,
  endsAt: `${SHOW_YEAR}-03-06T12:30:00.000Z`,
  organiserName: "Static Collective",
  location: CONFIRMED_PIN_LOCATION,
  ticketTypes: [{ id: "ga", name: "General admission", priceCents: 3000, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  ticketingMode: "sheltuh",
  status: "draft",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-20T01:02:03.456Z",
};

/** `null`: a new event. */
function renderEditor(initial: EventRecord | null = EVENT, organiserHasLogo?: boolean) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com" })}>
      <EventEditor
        getToken={vi.fn().mockResolvedValue("token")}
        initial={initial ?? undefined}
        organiserHasLogo={organiserHasLogo}
        onSaved={vi.fn()}
      />
    </FakeAuthProvider>,
  );
}

const save = () => fireEvent.click(screen.getByRole("button", { name: /^Save draft/ }));
const panel = (n: number) => document.querySelector<HTMLElement>(`[data-step-panel='${n}']`);

describe("the steps", () => {
  it("opens on Event page; only that step's cards are shown, and the others stay mounted", () => {
    renderEditor();
    expect(currentStep()).toBe(1);
    expect(panel(1)).toBeVisible();
    expect(panel(2)).not.toBeVisible();
    expect(panel(3)).not.toBeVisible();
    // Mounted, though hidden: their fields are in the document.
    expect(screen.getByLabelText("Quantity available")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add ticket type" })).toBeNull();
  });

  it("Next and Back only move between steps: what was typed stays, and nothing is saved", () => {
    renderEditor();
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "A new title" } });
    fireEvent.click(screen.getByRole("button", { name: "Next: Tickets" }));
    expect(currentStep()).toBe(2);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Early bird" } });
    fireEvent.click(screen.getByRole("button", { name: "Next: Publish" }));
    expect(currentStep()).toBe(3);
    expect(screen.queryByRole("button", { name: /^Next/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Back: Tickets" }));
    fireEvent.click(screen.getByRole("button", { name: "Back: Event page" }));
    expect(screen.getByLabelText("Event name")).toHaveValue("A new title");
    expect(screen.getByLabelText("Name")).toHaveValue("Early bird");
    expect(updateEventDraft).not.toHaveBeenCalled();
  });

  it("moves focus to the new step's title, which announces it", () => {
    renderEditor();
    showStep(2);
    expect(screen.getByRole("heading", { level: 2, name: "Add tickets" })).toHaveFocus();
  });

  it("the nav says which step is current, and which are complete", () => {
    renderEditor();
    const nav = screen.getByRole("navigation", { name: "Event steps" });
    expect(within(nav).getByRole("button", { name: "Event page, current step" })).toHaveAttribute("aria-current", "step");
    expect(within(nav).getByRole("button", { name: "Tickets, complete" })).toBeInTheDocument();
    // The pin isn't set on this one: the Event page step is incomplete when it isn't the current one.
    cleanup();
    renderEditor({ ...EVENT, location: undefined });
    showStep(2);
    expect(within(screen.getByRole("navigation", { name: "Event steps" })).getByRole("button", { name: "Event page" })).toBeInTheDocument();
  });
});

describe("a save that doesn't validate", () => {
  it("shows the first bad field's step and focuses it (a Tickets error while on the Publish step)", async () => {
    renderEditor();
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "0.5" } });
    showStep(3);
    save();
    await waitFor(() => expect(screen.getByLabelText("Price (A$)")).toHaveFocus());
    expect(currentStep()).toBe(2);
    expect(updateEventDraft).not.toHaveBeenCalled();
  });

  it("with errors on two steps: the first step's field is focused, the summary groups both, and the nav counts them", async () => {
    renderEditor();
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "0.5" } });
    showStep(2);
    save();
    await waitFor(() => expect(screen.getByLabelText("Event name")).toHaveFocus());
    expect(currentStep()).toBe(1);
    expect(screen.getByText("Not saved: 2 fields need fixing. The first one is focused.")).toHaveAttribute("role", "status");

    const summary = screen.getByRole("region", { name: "2 fields need fixing" });
    // Not an alert, and focus isn't taken: the field already is.
    expect(summary).not.toHaveAttribute("role", "alert");
    expect(within(summary).getByText("Event page")).toBeInTheDocument();
    expect(within(summary).getByText("Tickets")).toBeInTheDocument();
    expect(within(summary).getByRole("button", { name: "Title: Enter an event title." })).toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: "Event steps" });
    // One badge on each of Event page and Tickets: the number is for the eye, and each button's name says it in words.
    expect(nav.querySelectorAll("[data-step-errors]")).toHaveLength(2);
    for (const badge of nav.querySelectorAll("[data-step-errors]")) expect(badge).toHaveAttribute("aria-hidden", "true");
    expect(within(nav).getByRole("button", { name: "Event page, current step, 1 field needs fixing" })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Tickets, 1 field needs fixing" })).toBeInTheDocument();
    // The summary's title is a heading.
    expect(within(summary).getByRole("heading", { level: 3, name: "2 fields need fixing" })).toBeInTheDocument();
  });

  it("each summary link shows its step and focuses its field", async () => {
    renderEditor();
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Price (A$)"), { target: { value: "0.5" } });
    save();
    await waitFor(() => expect(screen.getByLabelText("Event name")).toHaveFocus());
    const summary = screen.getByRole("region", { name: "2 fields need fixing" });

    fireEvent.click(within(summary).getByRole("button", { name: /^Ticket 1 price: A paid ticket must cost at least/ }));
    await waitFor(() => expect(screen.getByLabelText("Price (A$)")).toHaveFocus());
    expect(currentStep()).toBe(2);

    fireEvent.click(within(summary).getByRole("button", { name: "Title: Enter an event title." }));
    await waitFor(() => expect(screen.getByLabelText("Event name")).toHaveFocus());
    expect(currentStep()).toBe(1);
  });

  it("the summary goes once the form saves", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor();
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "" } });
    save();
    await screen.findByRole("region", { name: "1 field needs fixing" });
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Back" } });
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("region", { name: /needs? fixing/ })).toBeNull());
  });

  it("the server's field errors show their step too, and are listed", async () => {
    const { ApiError } = await import("@/lib/api/client");
    updateEventDraft.mockRejectedValue(new ApiError(400, "Check the highlighted fields.", { "ticket-0-qty": "Enter how many are available." }));
    renderEditor();
    save();
    await waitFor(() => expect(screen.getByLabelText("Quantity available")).toHaveFocus());
    expect(currentStep()).toBe(2);
    expect(screen.getByRole("button", { name: "Ticket 1 quantity: Enter how many are available." })).toBeInTheDocument();
  });
});

describe("Before you publish (Check it)", () => {
  const row = (key: string) => {
    const element = document.querySelector<HTMLElement>(`[data-check='${key}']`);
    if (!element) throw new Error(`No Check it row ${key}`);
    return element;
  };

  it("a complete draft: every row done, in the frame's order, with nothing to press", () => {
    renderEditor();
    showStep(3);
    const keys = [...document.querySelectorAll("[data-check]")].map((element) => element.getAttribute("data-check"));
    // Good to know (the access details and age limit publishing needs) after the details: not in the frame.
    expect(keys).toEqual(["details", "good-to-know", "when", "venue", "tickets"]);
    for (const key of keys) expect(row(key!)).toHaveAttribute("data-state", "done");
    expect(row("details")).toHaveTextContent("Neon Static · Music");
    expect(row("good-to-know")).toHaveTextContent("Access details added · All ages");
    expect(row("tickets")).toHaveTextContent("1 ticket type · from A$30");
    expect(within(row("details")).queryByRole("button")).toBeNull();
    expect(screen.queryByText("Who can find this event?")).toBeNull();
    expect(screen.getByText("What happens next")).toBeInTheDocument();
  });

  it("an organiser without a profile picture: a Profile picture row to fix, and the picture field above Publish… to add one in place", () => {
    renderEditor(EVENT, false);
    showStep(3);
    const keys = [...document.querySelectorAll("[data-check]")].map((el) => el.getAttribute("data-check"));
    expect(keys).toEqual(["details", "good-to-know", "when", "venue", "tickets", "picture"]);
    expect(row("picture")).toHaveAttribute("data-state", "todo");
    expect(row("picture")).toHaveTextContent("Add a profile picture before you submit");
    // Never a link away (the editor has no autosave): the field is here, in one place only (with the publishing, just
    // before Publish…: never moved, so never remounted mid-upload), and the row's button goes to it.
    expect(document.querySelector("a[href='/dashboard/profile#logo']")).toBeNull();
    const fields = document.querySelectorAll<HTMLElement>("[data-editor-picture]");
    expect(fields).toHaveLength(1);
    expect(row("picture").closest("ul")!.parentElement!.contains(fields[0])).toBe(false);
    expect(fields[0].nextElementSibling).toBe(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(within(row("picture")).getByRole("button", { name: "Add picture: Profile picture" }));
    expect(screen.getByLabelText(/^Profile picture or logo/, { selector: "input" })).toHaveFocus();
    // A saved draft publishes from its Publish card, which refuses without one (tests/EventEditorPublish.test.tsx).
  });

  it("a new event whose organiser has no profile picture: Submit for review waits for it too, and goes to its picker last", () => {
    renderEditor(null, false);
    showStep(3);
    expect(row("picture")).toHaveAttribute("data-state", "todo");
    const submit = screen.getByRole("button", { name: "Submit for review" });
    expect(submit).toHaveAttribute("aria-disabled", "true");
    // The form's own fixes come first; the picture is one of the things counted.
    const todo = document.querySelectorAll("[data-check][data-state='todo']").length;
    expect(document.getElementById("edit-bar-note")).toHaveTextContent(`${todo} things to fix before you can submit`);
    fireEvent.click(submit);
    expect(screen.getByLabelText("Event name")).toHaveFocus();
  });

  it("a new event, never saved: only the picture field on the Publish step (no Publish… that couldn't do anything)", () => {
    renderEditor(null, false);
    showStep(3);
    expect(document.querySelectorAll("[data-editor-picture]")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Publish…" })).toBeNull();
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeInTheDocument();
  });

  it("a new event with only the picture to add: Submit for review marks the field invalid, with its error, and focuses it", async () => {
    renderEditor(null, false);
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Night Market" } });
    fillListingFields();
    fireEvent.click(screen.getByRole("button", { name: "Can’t find it? Enter it yourself" }));
    fireEvent.change(screen.getByLabelText("Venue name"), { target: { value: "The Venue" } });
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test St" } });
    fireEvent.change(screen.getByLabelText("Suburb"), { target: { value: "Fitzroy" } });
    fireEvent.click(await screen.findByRole("button", { name: "Drag to" }));
    fireEvent.click(screen.getByRole("button", { name: "This is the right spot" }));
    fireEvent.change(screen.getByLabelText("Starts · date"), { target: { value: `${SHOW_YEAR}-03-06` } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "20:00" } });
    fireEvent.change(screen.getByLabelText("Ends · date"), { target: { value: `${SHOW_YEAR}-03-06` } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "23:30" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "General Admission" } });
    showStep(3);
    const todo = [...document.querySelectorAll("[data-check][data-state='todo']")].map((el) => el.getAttribute("data-check"));
    expect(todo).toEqual(["picture"]);
    const picker = screen.getByLabelText(/^Profile picture or logo/, { selector: "input" });
    expect(picker).not.toHaveAttribute("aria-invalid");
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await waitFor(() => expect(picker).toHaveFocus());
    expect(picker).toHaveAttribute("aria-invalid", "true");
    expect(picker).toHaveAccessibleDescription(new RegExp(`^${PICTURE_SUBMIT_ERROR}`));
    expect(createEventDraft).not.toHaveBeenCalled();
  });

  it("a new event with only the picture to add, which is still uploading: Submit for review says so by the field, focused", async () => {
    let resolve: (record: unknown) => void = () => {};
    uploadOrganiserLogo.mockImplementationOnce(() => new Promise((r) => (resolve = r)));
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() });
    renderEditor(null, false);
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Night Market" } });
    fillListingFields();
    fireEvent.click(screen.getByRole("button", { name: "Can’t find it? Enter it yourself" }));
    fireEvent.change(screen.getByLabelText("Venue name"), { target: { value: "The Venue" } });
    fireEvent.change(screen.getByLabelText("Address"), { target: { value: "1 Test St" } });
    fireEvent.change(screen.getByLabelText("Suburb"), { target: { value: "Fitzroy" } });
    fireEvent.click(await screen.findByRole("button", { name: "Drag to" }));
    fireEvent.click(screen.getByRole("button", { name: "This is the right spot" }));
    fireEvent.change(screen.getByLabelText("Starts · date"), { target: { value: `${SHOW_YEAR}-03-06` } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "20:00" } });
    fireEvent.change(screen.getByLabelText("Ends · date"), { target: { value: `${SHOW_YEAR}-03-06` } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "23:30" } });
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "General Admission" } });
    showStep(3);
    const picker = screen.getByLabelText(/^Profile picture or logo/, { selector: "input" });
    fireEvent.change(picker, { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
    await screen.findByRole("img", { name: "Your new profile picture, uploading" });
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    const refusal = await screen.findByRole("group", { name: PICTURE_UPLOADING_TEXT });
    await waitFor(() => expect(refusal).toHaveFocus());
    expect(refusal.nextElementSibling).toBe(document.querySelector("[data-editor-picture]"));
    // Not "add one" (one's on its way), and nothing sent.
    expect(picker).not.toHaveAttribute("aria-invalid");
    expect(createEventDraft).not.toHaveBeenCalled();
    await act(async () => resolve({ organiserId: "org-1", status: "approved", displayName: "Static Collective", logoUrl: "/l?v=1" }));
    expect(screen.queryByRole("group", { name: PICTURE_UPLOADING_TEXT })).toBeNull();
    // Focus isn't dropped: back to the picker (a new event has no Publish…).
    await waitFor(() => expect(picker).toHaveFocus());
  });

  it("a new event, never saved: the picture added on the Publish step keeps everything typed, and the row is done", async () => {
    uploadOrganiserLogo.mockResolvedValue({ organiserId: "org-1", status: "approved", displayName: "Static Collective", logoUrl: "/l?v=1" });
    Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() });
    renderEditor(null, false);
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Unsaved Night" } });
    showStep(3);
    expect(row("picture")).toHaveAttribute("data-state", "todo");
    const todoBefore = document.querySelectorAll("[data-check][data-state='todo']").length;

    const picker = screen.getByLabelText(/^Profile picture or logo/, { selector: "input" });
    fireEvent.change(picker, { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
    expect(await screen.findByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", "/l?v=1");
    // Same editor, same step, the title still there; nothing was saved.
    expect(currentStep()).toBe(3);
    expect(screen.getByLabelText("Event name")).toHaveValue("Unsaved Night");
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(row("picture")).toHaveAttribute("data-state", "done");
    expect(row("picture")).toHaveTextContent("Added");
    expect(document.querySelectorAll("[data-check][data-state='todo']")).toHaveLength(todoBefore - 1);
    // The field stays, with the picture (its "saved" status is read; the picker keeps focus).
    expect(screen.getByRole("button", { name: "Remove picture" })).toBeInTheDocument();
  });

  it("with a profile picture, or while that isn't known, there's no Profile picture row", () => {
    renderEditor(EVENT, true);
    showStep(3);
    expect(document.querySelector("[data-check='picture']")).toBeNull();
    cleanup();
    renderEditor(EVENT);
    showStep(3);
    expect(document.querySelector("[data-check='picture']")).toBeNull();
  });

  it("a new, empty event: what's missing is said in words, with a way to it, and Submit for review waits", () => {
    renderEditor(null);
    showStep(3);
    expect(row("details")).toHaveAttribute("data-state", "todo");
    expect(row("details")).toHaveTextContent("Enter an event title.");
    expect(row("when")).toHaveTextContent("Add the start and end");
    // What's wrong with the tickets, in the form's own words.
    expect(row("tickets")).toHaveTextContent("Enter a ticket name.");
    const submit = screen.getByRole("button", { name: "Submit for review" });
    expect(submit).toHaveAttribute("aria-disabled", "true");
    expect(document.getElementById("edit-bar-note")).toHaveTextContent(/^\d+ things to fix before you can submit$/);
    // Pressed anyway, it goes to the first thing to fix.
    fireEvent.click(submit);
    expect(screen.getByLabelText("Event name")).toHaveFocus();
    expect(currentStep()).toBe(1);
  });

  it("follows the form, and each fix shows its step and focuses the control", () => {
    renderEditor(null);
    showStep(3);
    fireEvent.click(within(row("details")).getByRole("button", { name: "Fix: Photo and details" }));
    expect(screen.getByLabelText("Event name")).toHaveFocus();
    expect(currentStep()).toBe(1);

    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Night Market" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Food and music." } });
    showStep(3);
    // Named, but not yet what publishing needs: the summary is the next fix, then About's 50 words.
    expect(row("details")).toHaveAttribute("data-state", "todo");
    expect(row("details")).toHaveTextContent("Add a one-line summary.");
    fireEvent.click(within(row("details")).getByRole("button", { name: "Fix: Photo and details" }));
    expect(screen.getByLabelText("Summary")).toHaveFocus();
    fillListingFields();
    showStep(3);
    expect(row("details")).toHaveAttribute("data-state", "done");
    expect(row("good-to-know")).toHaveAttribute("data-state", "done");
    fireEvent.click(within(row("tickets")).getByRole("button", { name: /^Fix tickets/ }));
    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(currentStep()).toBe(2);
  });

  it("Date and time isn't done for an event that has ended, or that ends before it starts", () => {
    renderEditor({ ...EVENT, startsAt: "2020-03-06T09:00:00.000Z", endsAt: "2020-03-06T12:30:00.000Z" });
    showStep(3);
    expect(row("when")).toHaveAttribute("data-state", "todo");
    expect(row("when")).toHaveTextContent("This event has already ended");
    expect(within(row("when")).getByRole("button", { name: /^Fix date/ })).toBeInTheDocument();

    cleanup();
    renderEditor({ ...EVENT, startsAt: "2099-03-06T12:30:00.000Z", endsAt: "2099-03-06T09:00:00.000Z" });
    showStep(3);
    expect(row("when")).toHaveAttribute("data-state", "todo");
    expect(row("when")).toHaveTextContent("The end must be after the start");

    cleanup();
    renderEditor({ ...EVENT, startsAt: "2099-03-06T09:00:00.000Z", endsAt: "2099-03-06T12:30:00.000Z" });
    showStep(3);
    expect(row("when")).toHaveAttribute("data-state", "done");
  });

  it("a venue without its street address says so, with Add address", () => {
    renderEditor({ ...EVENT, venueAddress: "" });
    showStep(3);
    expect(row("venue")).toHaveAttribute("data-state", "todo");
    expect(row("venue")).toHaveTextContent("Street address missing");
    fireEvent.click(within(row("venue")).getByRole("button", { name: /^Add address/ }));
    expect(screen.getByLabelText("Address")).toHaveFocus();
  });

  it("advises only: a draft with gaps still saves what it can (the save's own checks decide)", async () => {
    renderEditor(null);
    showStep(3);
    // Step 3's bar is Back and Submit for review (frame 807:12226); the draft saves from step 1's Save draft.
    expect(screen.queryByRole("button", { name: /^Save draft/ })).toBeNull();
    showStep(1);
    expect(screen.getByRole("button", { name: /^Save draft/ })).not.toHaveAttribute("aria-disabled", "true");
    save();
    await screen.findByRole("region", { name: /fields? need(s)? fixing/ });
  });
});

describe("ticket descriptions", () => {
  it("doesn't repeat the row's name inside the open ticket (\"Ticket 1\" is for screen readers), with no hint under the description", () => {
    renderEditor();
    showStep(2);
    expect(screen.getByText("Ticket 1")).toHaveClass("sr-only");
    expect(screen.queryByText("Shown under the ticket name.")).not.toBeInTheDocument();
    expect(screen.queryByText("Buyers pick from these. You can add more later.")).not.toBeInTheDocument();
  });

  it("is optional, has a limit, and is sent trimmed with the ticket", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor();
    showStep(2);
    const field = screen.getByLabelText("Description (optional)");
    expect(field).toHaveAttribute("maxlength", "300");
    expect(field).toHaveValue("");
    fireEvent.change(field, { target: { value: "  Standing room, all four bands.  " } });
    // The count shows only near the limit (from 240 of 300).
    expect(screen.queryByText("34/300")).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "a".repeat(240) } });
    expect(screen.getByText("240/300")).toBeInTheDocument();
    expect(field).toHaveAccessibleDescription("240/300");
    fireEvent.change(field, { target: { value: "  Standing room, all four bands.  " } });
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect(updateEventDraft.mock.calls[0][1].ticketTypes[0]).toEqual({
      id: "ga",
      name: "General admission",
      description: "Standing room, all four bands.",
      priceCents: 3000,
      feePolicy: "buyer-pays",
      quantityAvailable: 10,
      // Always an explicit boolean (absent would keep the stored value).
      opensAfterPrevious: false,
      // Always sent too (absent would keep the stored value): 1 for a single ticket.
      admits: 1,
    });
  });

  it("round-trips: a saved description is shown for editing, and clearing it sends none", async () => {
    updateEventDraft.mockResolvedValue(EVENT);
    renderEditor({ ...EVENT, ticketTypes: [{ ...EVENT.ticketTypes[0], description: "Includes a drink." }] });
    showStep(2);
    const field = screen.getByLabelText("Description (optional)");
    expect(field).toHaveValue("Includes a drink.");
    fireEvent.change(field, { target: { value: "   " } });
    save();
    await waitFor(() => expect(updateEventDraft).toHaveBeenCalledTimes(1));
    expect("description" in updateEventDraft.mock.calls[0][1].ticketTypes[0]).toBe(false);
  });
});

describe("landmarks and headings", () => {
  it("a card isn't a landmark of its own; the venue's group (a focus target) and the legends' headings are", () => {
    renderEditor();
    expect(screen.queryByRole("region", { name: "Basics" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Date and time" })).toBeNull();
    expect(screen.getByRole("heading", { level: 3, name: "Basics" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Venue" })).toBeInTheDocument();
    showStep(2);
    // Step 2's cards as the frame draws them: Ticket types, Booking fee, then Seating and refunds (two selects).
    for (const name of ["Ticket types", "Booking fee", "Seating and refunds"]) {
      expect(screen.getByRole("heading", { level: 3, name })).toBeInTheDocument();
    }
    expect(screen.getByRole("combobox", { name: "Seating" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Refunds" })).toBeInTheDocument();
  });
});

describe("the preview", () => {
  it("the column (from 1280px): a phone card hidden from assistive tech, which opens the page, and Hide/Show is one button", () => {
    renderEditor();
    const column = screen.getByRole("complementary", { name: "Event page preview" });
    const card = column.querySelector("#steps-phone-preview");
    // The drawn card is hidden from assistive tech; a button over it, named, opens the real page.
    expect(card?.querySelector("[data-phone-preview]")?.closest("[aria-hidden='true']")).not.toBeNull();
    fireEvent.click(within(column).getByRole("button", { name: "Preview event page" }));
    expect(within(screen.getByRole("dialog", { name: "Preview" })).getByTitle("Event page preview").tagName).toBe("IFRAME");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Preview" })).getByRole("button", { name: "Close" }));
    expect(card).toHaveTextContent("Neon Static");
    expect(card).toHaveTextContent("Choose your tickets");
    // The buyer's all-inclusive price (A$30 + 6% + A$0.50).
    expect(card).toHaveTextContent("A$32.30");
    const hide = within(column).getByRole("button", { name: "Hide preview" });
    expect(hide).toHaveAttribute("aria-expanded", "true");
    expect(hide).toHaveAttribute("aria-controls", "steps-phone-preview");
    fireEvent.click(hide);
    const show = within(column).getByRole("button", { name: "Show preview" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(card).not.toBeVisible();
  });

  it("opens the page in a sheet from Preview event page, in a phone-width frame, and closes", () => {
    renderEditor();
    // The header's button (the column's card is the other way in, from 1280px).
    const button = screen.getAllByRole("button", { name: "Preview event page" }).find((el) => el.classList.contains("xl:hidden"));
    if (!button) throw new Error("no header Preview event page button");
    // Below 1280px only: the column shows the card from there.
    expect(button).toHaveClass("xl:hidden");
    fireEvent.click(button);
    const dialog = screen.getByRole("dialog", { name: "Preview" });
    const frame = within(dialog).getByTitle("Event page preview");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame).toHaveAttribute("tabindex", "-1");
    // A same-document srcdoc frame: no route, nothing to load from the network.
    expect(frame).toHaveAttribute("srcdoc");
    expect(frame).not.toHaveAttribute("src");
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByTitle("Event page preview")).toBeNull();
  });
});

describe("draftErrors (what a save checks, shared with the step markers and the checklist)", () => {
  const OK: DraftCheckInput = {
    title: "T",
    description: "D",
    venueName: "V",
    venueAddress: "A",
    place: { kind: "found", place: { name: "Fitzroy", state: "VIC", timeZone: "Australia/Melbourne" } },
    start: { date: `${SHOW_YEAR}-01-01`, time: "10:00" },
    end: { date: `${SHOW_YEAR}-01-01`, time: "12:00" },
    organiserMissing: false,
    isAdmin: false,
    platformManaged: false,
    ticketingMode: "sheltuh",
    externalTicketUrl: "",
    ticketTypes: [{ id: "a", name: "GA", priceCents: 2000, feePolicy: "buyer-pays", quantityAvailable: 5 }],
    refundPolicy: "no_change_of_mind",
    refundDays: Number.NaN,
  };

  it("none for a complete form", () => {
    expect(draftErrors(OK)).toEqual({});
  });

  it("the same messages by the same keys as before", () => {
    const errors = draftErrors({
      ...OK,
      title: " ",
      description: "",
      venueName: "",
      venueAddress: "",
      place: { kind: "empty" },
      start: { date: "", time: "" },
      end: { date: `${SHOW_YEAR}-01-01`, time: "" },
      organiserMissing: true,
      ticketTypes: [
        { id: "a", name: "", priceCents: 50, feePolicy: "buyer-pays", quantityAvailable: 0 },
        { id: "b", name: "B", priceCents: -1, feePolicy: "buyer-pays", quantityAvailable: 1.5 },
      ],
      refundPolicy: "days_before",
      refundDays: 99,
    });
    expect(errors).toEqual({
      title: "Enter an event title.",
      description: "Enter a description.",
      venueName: "Enter a venue name.",
      venueAddress: "Add the street address — buyers need it to find you.",
      suburb: "Enter a suburb or town.",
      start: "Enter a start date and time.",
      end: "Enter an end date and time.",
      organiserId: "Choose an organiser.",
      "ticket-0-name": "Enter a ticket name.",
      "ticket-0-price": "A paid ticket must cost at least A$1 (or make it free).",
      "ticket-0-qty": "Enter how many are available.",
      "ticket-1-price": "Enter a valid price.",
      "ticket-1-qty": "Enter how many are available.",
      refundDays: "Enter a whole number of days from 1 to 30.",
    });
  });

  it("last entry: at or after the start and before the end, on the start's date or the next (blank is fine)", () => {
    const at = (time: string) => ({ date: "", time });
    expect(draftErrors({ ...OK, lastEntry: undefined })).toEqual({});
    for (const time of ["", "10:00", "11:59"]) expect(draftErrors({ ...OK, lastEntry: at(time) })).toEqual({});
    // 9:00 comes round next on the 2nd (after the end); 12:00 is the end itself.
    for (const time of ["09:00", "12:00"]) {
      expect(draftErrors({ ...OK, lastEntry: at(time) })).toEqual({ lastEntry: "Last entry must be between the start and the end." });
    }
    // Overnight: 1:00 is the next day, inside 22:00 to 03:00.
    const overnight = { ...OK, start: { date: `${SHOW_YEAR}-01-01`, time: "22:00" }, end: { date: `${SHOW_YEAR}-01-02`, time: "03:00" } };
    expect(draftErrors({ ...overnight, lastEntry: at("01:00") })).toEqual({});
    // No start yet: only the start's own error.
    expect(draftErrors({ ...OK, start: { date: "", time: "" }, lastEntry: at("11:00") })).toEqual({ start: "Enter a start date and time." });
  });

  it("last entry: a partly typed time or a festival's missing date is an error, never dropped", () => {
    expect(draftErrors({ ...OK, lastEntry: { date: "", time: "", timePartial: true } })).toEqual({ lastEntry: "Enter a full time, or clear it." });
    // 1 Jan 10:00 to 3 Jan 12:00: a date is asked for, and taken as typed.
    const festival = { ...OK, end: { date: `${SHOW_YEAR}-01-03`, time: "12:00" } };
    expect(draftErrors({ ...festival, lastEntry: { date: "", time: "21:00" } })).toEqual({ lastEntry: "Enter a full date, or clear it." });
    expect(draftErrors({ ...festival, lastEntry: { date: `${SHOW_YEAR}-01-02`, time: "21:00" } })).toEqual({});
    expect(draftErrors({ ...festival, lastEntry: { date: `${SHOW_YEAR}-01-03`, time: "21:00" } })).toEqual({
      lastEntry: "Last entry must be between the start and the end.",
    });
  });

  it("the line on the ticket: checked for a Sheltüh-ticketed event only (blank is fine)", () => {
    expect(draftErrors({ ...OK, ticketNote: "" })).toEqual({});
    expect(draftErrors({ ...OK, ticketNote: "Be here. Be now." })).toEqual({});
    expect(draftErrors({ ...OK, ticketNote: "a".repeat(61) })).toEqual({ ticketNote: "The line on the ticket must be 60 characters or fewer." });
    expect(draftErrors({ ...OK, ticketNote: "See sheltuh.com" })).toEqual({ ticketNote: "The line on the ticket can't include links or web addresses." });
    expect(draftErrors({ ...OK, ticketingMode: "external", ticketTypes: [], ticketNote: "a".repeat(61) })).toEqual({});
  });

  it("puts last entry on step 1 and the line on the ticket on step 2, and names them in the summary", () => {
    expect(stepOfErrorKey("lastEntry")).toBe(1);
    expect(stepOfControlId("lastEntry")).toBe(1);
    expect(stepOfErrorKey("ticketNote")).toBe(2);
    expect(stepOfControlId("ticketNote")).toBe(2);
    expect(errorFieldLabel("lastEntry")).toBe("Last entry");
    expect(errorFieldLabel("ticketNote")).toBe("Line on the ticket");
  });

  it("an external event needs no tickets or refund days; an admin's needs its link", () => {
    expect(draftErrors({ ...OK, ticketingMode: "external", ticketTypes: [], refundPolicy: "days_before" })).toEqual({});
    expect(draftErrors({ ...OK, isAdmin: true, ticketingMode: "external", ticketTypes: [] })).toEqual({
      externalTicketUrl: "Enter the address of the page where tickets are sold.",
    });
  });
});
