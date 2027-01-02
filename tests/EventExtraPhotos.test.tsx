// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EventEditor from "@/components/dashboard/EventEditor";
import EventExtraPhotos from "@/components/events/EventExtraPhotos";
import { ApiError } from "@/lib/api/client";
import type { AdminEventRecord } from "@/lib/api/types";
import { MAX_EVENT_EXTRA_PHOTOS } from "@/lib/event-extra-photos";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/** Extra event photos (docs/architecture/admin-authoring.md): the admin editor's "More photos" and the event page's. */

vi.mock("@/lib/location-loader", async () => (await import("./test-utils/locationStub")).locationLoaderStub());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/lib/image", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/image")>()),
  prepareEventImage: vi.fn(async (file: File) => file),
}));
vi.mock("@/lib/api/events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/events")>()),
  fetchPrivateEventImage: vi.fn().mockResolvedValue("blob:preview"),
}));

const api = vi.hoisted(() => ({
  adminGetEvent: vi.fn(),
  adminUpdateEvent: vi.fn(),
  adminUploadEventImage: vi.fn(),
  adminAddEventExtraPhoto: vi.fn(),
  adminRemoveEventExtraPhoto: vi.fn(),
}));
vi.mock("@/lib/api/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/admin")>()),
  ...api,
}));

/** The event's nth version (its updatedAt). */
const v = (n: number) => `2026-10-20T0${n}:00:00.000Z`;

const EVENT: AdminEventRecord = {
  organiserId: "org-1",
  eventId: "evt-1",
  slug: "neon-static",
  title: "Neon Static",
  description: "Four bands.",
  category: "live-music",
  venueName: "The Tote",
  venueAddress: "71 Johnston St",
  suburb: "Collingwood",
  startsAt: "2027-03-06T09:00:00.000Z",
  endsAt: "2027-03-06T12:30:00.000Z",
  organiserName: "Sheltüh Presents",
  imageUrl: "/api/events/evt-1/image?v=1",
  ticketTypes: [{ id: "ga", name: "Free entry", priceCents: 0, feePolicy: "buyer-pays", quantityAvailable: 10 }],
  ticketingMode: "sheltuh",
  externalFree: false,
  externalProvider: null,
  ticketingLocked: true,
  status: "published",
  moderationLog: [],
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: v(1),
  organiserPlatformManaged: true,
  curation: { boost: 1, excluded: false },
};
const photo = (n: number) => ({ photoId: `p${n}`, url: `/api/events/evt-1/photos/p${n}` });
const file = (name: string) => new File([name], name, { type: "image/jpeg" });
const picker = () => screen.getByLabelText<HTMLInputElement>("Add another photo");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
const saved = () =>
  waitFor(() => expect(screen.getByRole("button", { name: "Save changes" })).not.toHaveAttribute("aria-disabled", "true"));

function editor(initial: AdminEventRecord) {
  const onSaved = vi.fn();
  render(
    <FakeAuthProvider value={fakeAuthValue({ email: "admin@sheltuh.example", isAdmin: true })}>
      <EventEditor mode="admin" initial={initial} getToken={vi.fn().mockResolvedValue("token")} onSaved={onSaved} />
    </FakeAuthProvider>,
  );
  return onSaved;
}

beforeEach(() => {
  let n = 0;
  URL.createObjectURL = () => `blob:${n++}`;
  URL.revokeObjectURL = () => {};
});
afterEach(() => {
  cleanup();
  for (const fn of Object.values(api)) fn.mockReset();
});

describe("the admin editor on a live event", () => {
  it("with no photo, takes the first as the main one and then offers more; both save together", async () => {
    api.adminUpdateEvent.mockResolvedValueOnce({ ...EVENT, imageUrl: undefined, updatedAt: v(2) });
    api.adminUploadEventImage.mockResolvedValueOnce({ ...EVENT, updatedAt: v(3) });
    api.adminAddEventExtraPhoto.mockResolvedValueOnce({ ...EVENT, extraPhotos: [photo(1)], updatedAt: v(4) });
    editor({ ...EVENT, imageUrl: undefined });
    expect(screen.queryByLabelText("Add another photo")).toBeNull();
    fireEvent.change(document.getElementById("event-image")!, { target: { files: [file("main.jpg")] } });
    await waitFor(() => expect(picker()).not.toHaveAttribute("aria-disabled"));
    fireEvent.change(picker(), { target: { files: [file("crowd.jpg")] } });
    fireEvent.change(await screen.findByRole("textbox", { name: /Extra photo 1: What it shows/ }), { target: { value: "The crowd" } });
    save();
    await waitFor(() => expect(api.adminAddEventExtraPhoto).toHaveBeenCalledTimes(1));
    expect(api.adminUploadEventImage).toHaveBeenCalledTimes(1);
    expect(api.adminAddEventExtraPhoto.mock.calls[0].slice(0, 3)).toEqual(["evt-1", expect.any(File), "The crowd"]);

    // The next save is made against the last photo's version.
    await saved();
    api.adminUpdateEvent.mockResolvedValueOnce({ ...EVENT, extraPhotos: [photo(1)], updatedAt: v(5) });
    save();
    await waitFor(() => expect(api.adminUpdateEvent).toHaveBeenCalledTimes(2));
    expect(api.adminUpdateEvent.mock.calls[1][1].expectedUpdatedAt).toBe(v(4));
    await saved();
    expect(api.adminAddEventExtraPhoto).toHaveBeenCalledTimes(1);
  });

  it("removes a saved one on save, and nothing before", async () => {
    const both = { ...EVENT, extraPhotos: [photo(1), { ...photo(2), description: "The band" }] };
    api.adminUpdateEvent.mockResolvedValueOnce({ ...both, updatedAt: v(2) });
    api.adminRemoveEventExtraPhoto.mockResolvedValueOnce({ ...EVENT, extraPhotos: [both.extraPhotos[1]], updatedAt: v(3) });
    const onSaved = editor(both);
    const group = screen.getByRole("group", { name: "More photos" });
    expect(within(group).getAllByRole("listitem")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Remove extra photo 1" }));
    expect(within(group).getAllByRole("listitem")).toHaveLength(1);
    expect(api.adminRemoveEventExtraPhoto).not.toHaveBeenCalled();
    save();
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.adminRemoveEventExtraPhoto).toHaveBeenCalledWith("evt-1", "p1", expect.any(Function));
    expect(within(group).getByText("The band")).toBeInTheDocument();
  });

  it("keeps what went through when a later one is refused, says why by the field, and retries only the rest", async () => {
    api.adminUpdateEvent.mockResolvedValueOnce({ ...EVENT, updatedAt: v(2) });
    api.adminAddEventExtraPhoto
      .mockResolvedValueOnce({ ...EVENT, extraPhotos: [photo(1)], updatedAt: v(3) })
      .mockRejectedValueOnce(new ApiError(413, "That image is too large.", { extraPhotos: "Use a smaller image." }));
    editor(EVENT);
    fireEvent.change(picker(), { target: { files: [file("a.jpg"), file("b.jpg")] } });
    await screen.findByRole("textbox", { name: /Extra photo 2/ });
    save();
    expect(await screen.findByText("Use a smaller image.")).toBeInTheDocument();
    expect(picker()).toHaveAttribute("aria-invalid", "true");
    await waitFor(() => expect(picker()).toHaveFocus());
    await saved();

    api.adminUpdateEvent.mockResolvedValueOnce({ ...EVENT, extraPhotos: [photo(1)], updatedAt: v(4) });
    api.adminAddEventExtraPhoto.mockResolvedValueOnce({ ...EVENT, extraPhotos: [photo(1), photo(2)], updatedAt: v(5) });
    save();
    await waitFor(() => expect(api.adminAddEventExtraPhoto).toHaveBeenCalledTimes(3));
    expect(api.adminUpdateEvent.mock.calls[1][1].expectedUpdatedAt).toBe(v(3));
    expect((api.adminAddEventExtraPhoto.mock.calls[2][1] as File).name).toBe("b.jpg");
  });

  it("shows each photo as saved while the next one goes up", async () => {
    api.adminUpdateEvent.mockResolvedValueOnce({ ...EVENT, updatedAt: v(2) });
    let finish: (record: AdminEventRecord) => void = () => {};
    api.adminAddEventExtraPhoto
      .mockResolvedValueOnce({ ...EVENT, extraPhotos: [photo(1)], updatedAt: v(3) })
      .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    editor(EVENT);
    fireEvent.change(picker(), { target: { files: [file("a.jpg"), file("b.jpg")] } });
    await screen.findByRole("textbox", { name: /Extra photo 2/ });
    save();
    await waitFor(() => expect(api.adminAddEventExtraPhoto).toHaveBeenCalledTimes(2));
    const rows = () => within(screen.getByRole("group", { name: "More photos" })).getAllByRole("listitem");
    expect(rows()).toHaveLength(2);
    expect(within(rows()[0]).getByText("Photo 1")).toBeInTheDocument();
    finish({ ...EVENT, extraPhotos: [photo(1), photo(2)], updatedAt: v(4) });
    await saved();
    expect(rows()).toHaveLength(2);
  });

  describe("when a photo went through but its answer was lost", () => {
    const LOST = () => new ApiError(0, "Couldn't reach the server.");
    const stale = () => new ApiError(409, "Changed.", { expectedUpdatedAt: "Changed." });
    /** The server's side of the save: a stale version is refused, as the API does. */
    function serve(current: { record: AdminEventRecord }) {
      api.adminGetEvent.mockImplementation(async () => current.record);
      api.adminUpdateEvent.mockImplementation(async (_id: string, input: { title: string; expectedUpdatedAt: string }) => {
        if (input.expectedUpdatedAt !== current.record.updatedAt) throw stale();
        return (current.record = { ...current.record, title: input.title, updatedAt: next(current.record) });
      });
    }
    const next = (record: AdminEventRecord) => new Date(Date.parse(record.updatedAt) + 60_000).toISOString();

    /** Two extra photos chosen and saved; the first is stored, but its answer never comes. */
    async function loseTheFirst(current: { record: AdminEventRecord }) {
      serve(current);
      const add = async (_id: string, image: File) => {
        const have = current.record.extraPhotos ?? [];
        const photoId = image.name;
        if (have.some((p) => p.photoId === photoId)) return current.record;
        return (current.record = { ...current.record, extraPhotos: [...have, { photoId, url: `/p/${photoId}` }], updatedAt: next(current.record) });
      };
      api.adminAddEventExtraPhoto.mockImplementation(add).mockImplementationOnce(async (id: string, image: File) => {
        await add(id, image);
        throw LOST();
      });
      const onSaved = editor(EVENT);
      fireEvent.change(picker(), { target: { files: [file("a.jpg"), file("b.jpg")] } });
      await screen.findByRole("textbox", { name: /Extra photo 2/ });
      save();
      await screen.findByText("Couldn't reach the server.");
      await saved();
      return onSaved;
    }

    it("the next save goes on from the photos: no false conflict, each photo once", async () => {
      const current = { record: EVENT };
      await loseTheFirst(current);
      save();
      await waitFor(() => expect(current.record.extraPhotos).toHaveLength(2));
      await saved();
      expect(current.record.extraPhotos!.map((p) => p.photoId)).toEqual(["a.jpg", "b.jpg"]);
      expect(api.adminUpdateEvent).toHaveBeenCalledTimes(1);
      expect(screen.queryByText(/changed this event/)).toBeNull();
      // And the save after that is against the last photo's version.
      save();
      await waitFor(() => expect(api.adminUpdateEvent).toHaveBeenCalledTimes(2));
      await saved();
      expect(screen.queryByText(/changed this event/)).toBeNull();
    });

    it("details edited before the retry are saved too", async () => {
      const current = { record: EVENT };
      await loseTheFirst(current);
      fireEvent.change(screen.getByDisplayValue("Neon Static"), { target: { value: "Neon Static II" } });
      save();
      await waitFor(() => expect(current.record.extraPhotos).toHaveLength(2));
      await saved();
      expect(current.record.title).toBe("Neon Static II");
    });

    it("someone else's change meanwhile is still a conflict, and isn't overwritten", async () => {
      const current = { record: EVENT };
      await loseTheFirst(current);
      current.record = { ...current.record, description: "Five bands.", updatedAt: next(current.record) };
      save();
      expect(await screen.findByText(/changed this event/)).toBeInTheDocument();
      expect(current.record.description).toBe("Five bands.");
    });

    it("the main photo too", async () => {
      const current = { record: EVENT };
      serve(current);
      const upload = async () => (current.record = { ...current.record, imageUrl: "/api/events/evt-1/image?v=2", updatedAt: next(current.record) });
      api.adminUploadEventImage.mockImplementation(upload).mockImplementationOnce(async () => {
        await upload();
        throw LOST();
      });
      const onSaved = editor(EVENT);
      fireEvent.change(document.getElementById("event-image")!, { target: { files: [file("main.jpg")] } });
      await screen.findByRole("button", { name: "Discard new photo" });
      save();
      await screen.findByText("Couldn't reach the server.");
      await saved();
      save();
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(api.adminUploadEventImage).toHaveBeenCalledTimes(2);
      expect(screen.queryByText(/changed this event/)).toBeNull();
    });
  });

  it("stops at the limit and says so", async () => {
    editor({ ...EVENT, extraPhotos: Array.from({ length: MAX_EVENT_EXTRA_PHOTOS - 1 }, (_, i) => photo(i)) });
    fireEvent.change(picker(), { target: { files: [file("a.jpg"), file("b.jpg")] } });
    expect(await screen.findByText(/Only 1 more can be added/)).toBeInTheDocument();
    expect(picker()).toHaveAttribute("aria-disabled", "true");
    expect(screen.getAllByRole("button", { name: /^Remove extra photo/ })).toHaveLength(MAX_EVENT_EXTRA_PHOTOS);
  });
});

describe("the event page's More photos", () => {
  it("shows each, described or numbered, opening the whole photo; nothing without any", () => {
    const { container, rerender } = render(<EventExtraPhotos photos={undefined} title="Neon Static" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<EventExtraPhotos photos={[{ ...photo(1), description: "The band" }, photo(2)]} title="Neon Static" />);
    expect(screen.getByRole("heading", { name: "More photos" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /^The band/ })).toHaveAttribute("href", "/api/events/evt-1/photos/p1");
    expect(screen.getByRole("img", { name: "Neon Static, extra photo 2" })).toBeInTheDocument();
  });

  it("leaves out a photo that doesn't load, and the heading when none do", () => {
    const { container } = render(<EventExtraPhotos photos={[photo(1), photo(2)]} title="Neon Static" />);
    fireEvent.error(screen.getByRole("img", { name: "Neon Static, extra photo 1" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("img", { name: "Neon Static, extra photo 2" })).toBeInTheDocument();
    fireEvent.error(screen.getByRole("img", { name: "Neon Static, extra photo 2" }));
    expect(container).toBeEmptyDOMElement();
  });
});
