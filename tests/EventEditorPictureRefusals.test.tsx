// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor, { PICTURE_UPLOADING_TEXT } from "@/components/dashboard/EventEditor";
import { LOGO_SIGN_IN_IN_PLACE } from "@/components/dashboard/OrganiserLogoField";
import { ApiError } from "@/lib/api/client";
import type { EventRecord, OrganiserRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { showStep } from "./test-utils/editorSteps";
import { CONFIRMED_PIN_LOCATION, stubMatchMedia, unstubMatchMedia } from "./test-utils/pinMapStub";
import { LISTING_READY } from "./test-utils/listingReady";

/**
 * The editor's picture field and publishing, where they meet (code review of the in-place picture field): Publish now,
 * Send for review pressed mid-upload (refused here, never sent), a picture saved while a publish was out, and an
 * expired session on the Manage page's Publish panel (a modal dialog: the sign-in is in it).
 */

vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("@/components/dashboard/VenuePinMapLeaflet", async () => (await import("./test-utils/pinMapStub")).leafletStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/api/analytics", () => ({ getEventAnalytics: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/api/holder-messages", () => ({
  listHolderMessages: vi.fn(() => new Promise(() => {})),
  sendHolderMessage: vi.fn(),
}));
vi.mock("@/lib/api/event-orders", () => ({ downloadEventOrdersCsv: vi.fn() }));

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
    publishConflictCode: actual.publishConflictCode,
    updateEventDraft: (...args: unknown[]) => updateEventDraft(...args),
    createEventDraft: vi.fn(),
    publishEvent: (...args: unknown[]) => publishEvent(...args),
    uploadEventImage: vi.fn(),
    deleteEventImage: vi.fn(),
  };
});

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
  for (const fn of [updateEventDraft, publishEvent, uploadOrganiserLogo]) fn.mockReset();
  updateEventDraft.mockImplementation(async () => ({ ...EVENT }));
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
const REJECTED: EventRecord = {
  ...EVENT,
  status: "rejected",
  rejectionReason: "Add the set times.",
  moderationLog: [
    { action: "submitted", by: "sheltuh", at: "2026-10-20T00:00:00.000Z" },
    { action: "rejected", by: "sheltuh", at: "2026-10-21T00:00:00.000Z" },
  ],
};
const SAVED = (logoUrl: string): OrganiserRecord =>
  ({ organiserId: "org-1", status: "approved", displayName: "Test Org", logoUrl }) as OrganiserRecord;
const LOGO_REFUSAL = new ApiError(400, "Add a profile picture before publishing.", { logo: "Add a profile picture before publishing." }, {
  error: "Add a profile picture before publishing.",
  code: "logo_required",
});

/** An upload held open until `resolve` is called with what the API answers. */
function heldUpload() {
  let resolve: (record: OrganiserRecord) => void = () => {};
  uploadOrganiserLogo.mockImplementationOnce(() => new Promise<OrganiserRecord>((r) => (resolve = r)));
  return (record: OrganiserRecord) => act(async () => resolve(record));
}

function renderEditor(initial: EventRecord, { layout, signIn }: { layout?: "manage"; signIn?: () => Promise<void> } = {}) {
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com", ...(signIn ? { signIn } : {}) })}>
      <EventEditor
        getToken={vi.fn().mockResolvedValue("token")}
        initial={initial}
        onSaved={vi.fn()}
        organiserHasLogo={false}
        layout={layout}
      />
    </FakeAuthProvider>,
  );
  if (!layout) showStep(3);
}

const picker = () => screen.getByLabelText(/^Profile picture or logo/, { selector: "input" });
const pick = () => fireEvent.change(picker(), { target: { files: [new File(["png"], "logo.png", { type: "image/png" })] } });
const field = () => document.querySelector<HTMLElement>("[data-editor-picture]")!;

describe("EventEditor — publishing while the picture uploads", () => {
  it("Publish now mid-upload: refused here (nothing saved or sent), focused; once saved the refusal goes and Publish… has focus", async () => {
    const finish = heldUpload();
    renderEditor(EVENT);
    pick();
    expect(await within(field()).findByRole("img", { name: "Your new profile picture, uploading" })).toBeInTheDocument();
    // Publish… isn't refused (the picture is on its way): the question opens.
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));

    const refusal = await screen.findByRole("group", { name: PICTURE_UPLOADING_TEXT });
    await waitFor(() => expect(refusal).toHaveFocus());
    // By the field (right before it), never sent: the API would refuse it for want of a picture.
    expect(refusal.nextElementSibling).toBe(field());
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(publishEvent).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Publish now" })).toBeNull();

    await finish(SAVED("/l?v=1"));
    expect(screen.queryByRole("group", { name: PICTURE_UPLOADING_TEXT })).toBeNull();
    // Focus isn't dropped to the page: on to Publish…, which now asks as usual.
    await waitFor(() => expect(screen.getByRole("button", { name: "Publish…" })).toHaveFocus());
    expect(document.querySelector("[data-check='picture']")).toHaveAttribute("data-state", "done");
  });

  it("Send for review mid-upload (a rejected event, no question): the same, and Send for review has focus after", async () => {
    const finish = heldUpload();
    renderEditor(REJECTED);
    pick();
    await within(field()).findByRole("img", { name: "Your new profile picture, uploading" });
    fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
    const refusal = await screen.findByRole("group", { name: PICTURE_UPLOADING_TEXT });
    await waitFor(() => expect(refusal).toHaveFocus());
    expect(updateEventDraft).not.toHaveBeenCalled();
    expect(publishEvent).not.toHaveBeenCalled();

    await finish(SAVED("/l?v=1"));
    expect(screen.queryByRole("group", { name: PICTURE_UPLOADING_TEXT })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send for review" })).toHaveFocus());
  });

  it("an upload that fails: the refusal goes too (the field says why), focus on to Publish…", async () => {
    let reject: (err: unknown) => void = () => {};
    uploadOrganiserLogo.mockImplementationOnce(() => new Promise((_, r) => (reject = r)));
    renderEditor(REJECTED);
    pick();
    await within(field()).findByRole("img", { name: "Your new profile picture, uploading" });
    fireEvent.click(screen.getByRole("button", { name: "Send for review" }));
    await waitFor(() => expect(screen.getByRole("group", { name: PICTURE_UPLOADING_TEXT })).toHaveFocus());
    await act(async () => reject(new ApiError(500, "Boom.")));
    expect(within(field()).getByRole("alert")).toHaveTextContent("Couldn’t upload that picture. Try again.");
    expect(screen.queryByRole("group", { name: PICTURE_UPLOADING_TEXT })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "Send for review" })).toHaveFocus());
  });

  it("a picture saved while the publish was out: the API's refusal doesn't wipe it, and says to try again", async () => {
    uploadOrganiserLogo.mockResolvedValueOnce(SAVED("/l?v=1"));
    renderEditor(EVENT);
    pick();
    expect(await within(field()).findByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", "/l?v=1");

    let refusePublish: (err: unknown) => void = () => {};
    publishEvent.mockImplementationOnce(() => new Promise((_, reject) => (refusePublish = reject)));
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(1));
    // A new picture, saved before the API's answer (it found none: removed in another tab, say).
    uploadOrganiserLogo.mockResolvedValueOnce(SAVED("/l?v=2"));
    pick();
    await waitFor(() => expect(within(field()).getByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", "/l?v=2"));
    await act(async () => refusePublish(LOGO_REFUSAL));

    const refusal = await screen.findByRole("group", { name: /^Your picture finished saving just after this was sent/ });
    await waitFor(() => expect(refusal).toHaveFocus());
    // Still the picture: the row's done, nothing asks for one.
    expect(within(field()).getByRole("img", { name: "Your profile picture" })).toHaveAttribute("src", "/l?v=2");
    expect(document.querySelector("[data-check='picture']")).toHaveAttribute("data-state", "done");
    expect(screen.queryByRole("group", { name: /^Add a profile picture/ })).toBeNull();
    // Trying again goes through.
    publishEvent.mockResolvedValueOnce({ ...EVENT, status: "published" });
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    await waitFor(() => expect(publishEvent).toHaveBeenCalledTimes(2));
  });

  it("with none saved meanwhile, the API's refusal still says to add one", async () => {
    uploadOrganiserLogo.mockResolvedValueOnce(SAVED("/l?v=1"));
    renderEditor(EVENT);
    pick();
    await within(field()).findByRole("img", { name: "Your profile picture" });
    publishEvent.mockRejectedValueOnce(LOGO_REFUSAL);
    fireEvent.click(screen.getByRole("button", { name: "Publish…" }));
    fireEvent.click(screen.getByRole("button", { name: "Publish now" }));
    const refusal = await screen.findByRole("group", { name: /^Add a profile picture before you publish or submit\./ });
    await waitFor(() => expect(refusal).toHaveFocus());
    expect(within(field()).getByText("No picture yet")).toBeInTheDocument();
  });
});

describe("EventEditor — the Manage page's Publish panel: an expired session signs in there", () => {
  const panel = () => document.getElementById("panel-publish") as HTMLDialogElement;

  it("from the picture field: the sign-in is in the open panel (not behind it), its password focused; signing in clears the field's note", async () => {
    uploadOrganiserLogo.mockRejectedValueOnce(new SessionExpiredError());
    const signIn = vi.fn().mockResolvedValue(undefined);
    renderEditor(EVENT, { layout: "manage", signIn });
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    await waitFor(() => expect(panel()).toHaveAttribute("open"));
    // Refused for want of a picture, the field under the refusal: one chosen there.
    await within(panel()).findByRole("group", { name: /^Add a profile picture/ });
    pick();

    const password = await within(panel()).findByLabelText("Password");
    await waitFor(() => expect(password).toHaveFocus());
    // One alert (the panel's sign-in); the field's note points to it without a second alert or a link away.
    const alerts = within(panel()).getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toHaveTextContent(new SessionExpiredError().message);
    expect(within(field()).getByText(LOGO_SIGN_IN_IN_PLACE)).toBeInTheDocument();
    expect(within(field()).queryByRole("link")).toBeNull();

    fireEvent.change(password, { target: { value: "hunter2" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(signIn).toHaveBeenCalledWith("owner@example.com", "hunter2", undefined));
    await waitFor(() => expect(within(panel()).queryByLabelText("Password")).toBeNull());
    expect(within(field()).queryByText(LOGO_SIGN_IN_IN_PLACE)).toBeNull();
    // Said in the panel (the page's own line is behind it), focus back on Publish….
    expect(within(panel()).getByText(/^Signed in again\./)).toHaveAttribute("role", "status");
    await waitFor(() => expect(within(panel()).getByRole("button", { name: "Publish…" })).toHaveFocus());
    expect(panel()).toHaveAttribute("open");
  });

  it("from Publish now: the same sign-in in the panel, and the question back after it", async () => {
    updateEventDraft.mockRejectedValueOnce(new SessionExpiredError());
    const signIn = vi.fn().mockResolvedValue(undefined);
    render(
      <FakeAuthProvider value={fakeAuthValue({ email: "owner@example.com", signIn })}>
        <EventEditor getToken={vi.fn().mockResolvedValue("token")} initial={EVENT} onSaved={vi.fn()} organiserHasLogo layout="manage" />
      </FakeAuthProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
    fireEvent.click(await within(panel()).findByRole("button", { name: "Publish now" }));
    const password = await within(panel()).findByLabelText("Password");
    expect(within(panel()).getByRole("alert")).toHaveTextContent(new SessionExpiredError().message);
    fireEvent.change(password, { target: { value: "hunter2" } });
    fireEvent.click(within(panel()).getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(within(panel()).queryByLabelText("Password")).toBeNull());
    await waitFor(() => expect(within(panel()).getByRole("button", { name: "Cancel" })).toHaveFocus());
  });
});
