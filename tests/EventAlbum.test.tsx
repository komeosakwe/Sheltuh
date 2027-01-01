// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import EventAlbum from "@/components/event-album/EventAlbum";
import { ApiError } from "@/lib/api/client";
import type { EventAlbumPage, EventAlbumSummary, EventChatMe, EventChatState, EventPhoto } from "@/lib/api/types";

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const api = {
  getEventChat: vi.fn(),
  getPublicEventBySlug: vi.fn(),
  getEventAlbum: vi.fn(),
  createAlbumUpload: vi.fn(),
  putAlbumUploadWithProgress: vi.fn(),
  addAlbumPhoto: vi.fn(),
  getAlbumPhotoDownload: vi.fn(),
  deleteAlbumPhoto: vi.fn(),
  reportAlbumPhoto: vi.fn(),
  hideAlbumPhoto: vi.fn(),
  unhideAlbumPhoto: vi.fn(),
  setEventAlbumSettings: vi.fn(),
  shrinkPhoto: vi.fn(),
  blockMember: vi.fn(),
};
vi.mock("@/lib/api/messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/messages")>()),
  blockMember: (...args: unknown[]) => api.blockMember(...args),
}));
vi.mock("@/lib/api/event-chat", () => ({ getEventChat: (...args: unknown[]) => api.getEventChat(...args) }));
vi.mock("@/lib/api/public-events", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/public-events")>()),
  getPublicEventBySlug: (...args: unknown[]) => api.getPublicEventBySlug(...args),
}));
vi.mock("@/lib/api/event-album", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/event-album")>()),
  getEventAlbum: (...args: unknown[]) => api.getEventAlbum(...args),
  createAlbumUpload: (...args: unknown[]) => api.createAlbumUpload(...args),
  putAlbumUploadWithProgress: (...args: unknown[]) => api.putAlbumUploadWithProgress(...args),
  addAlbumPhoto: (...args: unknown[]) => api.addAlbumPhoto(...args),
  getAlbumPhotoDownload: (...args: unknown[]) => api.getAlbumPhotoDownload(...args),
  deleteAlbumPhoto: (...args: unknown[]) => api.deleteAlbumPhoto(...args),
  reportAlbumPhoto: (...args: unknown[]) => api.reportAlbumPhoto(...args),
  hideAlbumPhoto: (...args: unknown[]) => api.hideAlbumPhoto(...args),
  unhideAlbumPhoto: (...args: unknown[]) => api.unhideAlbumPhoto(...args),
  setEventAlbumSettings: (...args: unknown[]) => api.setEventAlbumSettings(...args),
}));
vi.mock("@/components/event-album/shrink-photo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/event-album/shrink-photo")>()),
  // jsdom can't decode or draw: the shrinking itself is tested in tests/shrink-photo.test.ts.
  preparePhoto: async (file: File) => {
    const body = (await api.shrinkPhoto(file)) as Blob;
    return { body, sizeBytes: body.size, contentType: "image/jpeg" };
  },
  photoPreview: async () => null,
}));
vi.mock("@/lib/auth/useAccountOwner", () => ({
  useAccountOwner: () => ({ owner: { userId: "u1", email: "sam@example.com" }, otherAccount: false, getOwnerToken: async () => "token" }),
}));
const reauth = { signIn: () => undefined as void };
vi.mock("@/components/auth/InlineReauth", () => ({
  default: ({ onSignedIn }: { onSignedIn: () => void }) => {
    reauth.signIn = onSignedIn;
    return <p>Sign in again here</p>;
  },
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

const EVENT_ID = "e1";
const NOW = Date.parse("2026-11-14T12:00:00.000Z");
const getToken = async () => "token";
const MIA = { chatMemberId: "mia", displayName: "Mia T.", isHost: false };
const JO = { chatMemberId: "jo", displayName: "Jo", isHost: false };
const ME = { chatMemberId: "me", displayName: "Sam K.", isHost: false };

beforeEach(() => {
  for (const fn of Object.values(api)) fn.mockReset();
  vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "1");
  vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM", "1");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  api.getPublicEventBySlug.mockResolvedValue({
    eventId: EVENT_ID,
    slug: "neon-static",
    title: "Neon Static",
    startsAt: "2026-11-14T09:00:00.000Z",
    endsAt: "2026-11-14T13:00:00.000Z",
    timeZone: "Australia/Melbourne",
    organiserName: "Here & Now",
  });
  api.shrinkPhoto.mockImplementation(async (file: File) => new Blob([file.name], { type: "image/jpeg" }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function summary(over: Partial<EventAlbumSummary> = {}): EventAlbumSummary {
  return {
    enabled: true,
    locked: false,
    uploadsOpenAt: "2026-11-14T08:00:00.000Z",
    uploadsCloseAt: "2026-11-17T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    photoCount: 3,
    yourPhotoCount: 1,
    uploadsLeft: 29,
    canUpload: true,
    ...over,
  };
}

function state(me: Partial<EventChatMe> = {}, album: EventAlbumSummary | null = summary()): EventChatState {
  return {
    eventId: EVENT_ID,
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: "2026-11-13T09:00:00.000Z",
    postingClosesAt: "2026-11-15T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    memberCount: 12,
    me: { member: true, isHost: false, canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0, chatMemberId: "me", ...me },
    ...(album ? { album } : {}),
  };
}

function photo(seq: number, uploader = MIA, over: Partial<EventPhoto> = {}): EventPhoto {
  return {
    photoId: `p${seq}`,
    seq,
    width: 1600,
    height: 1200,
    addedAt: new Date(NOW - (10 - seq) * 60_000).toISOString(),
    uploader,
    fromYou: uploader === ME,
    thumbUrl: `https://r2.example/p${seq}/thumb.webp`,
    fullUrl: `https://r2.example/p${seq}/full.jpg`,
    downloadUrl: `/api/events/${EVENT_ID}/album/p${seq}/download`,
    ...over,
  };
}

function albumPage(items: EventPhoto[], over: Partial<EventAlbumPage> = {}): EventAlbumPage {
  return {
    items,
    nextAfter: items[0]?.seq ?? 0,
    hasMore: false,
    removedSince: [],
    serverTime: new Date(Date.now()).toISOString(),
    album: summary({ photoCount: items.length }),
    ...over,
  };
}

const three = () => [photo(3, JO, { caption: "Doors at 8" }), photo(2, ME), photo(1)];

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderAlbum(props: { initialPhotoId?: string } = {}, reactStrictMode = false) {
  const view = render(<EventAlbum eventId={EVENT_ID} slug="neon-static" getToken={getToken} {...props} />, { reactStrictMode });
  await advance(0);
  return view;
}

function grid() {
  return screen.getByRole("list", { name: "Photos from Neon Static" });
}

function status() {
  // The page's region, or the viewer's while it's open (the page's is emptied then).
  const regions = screen.getAllByRole("status", { hidden: true }).filter((r) => r.classList.contains("sr-only"));
  return regions.map((r) => r.textContent).join(" ");
}

/** The viewer's "2 of 3" (the live region may say the same words). */
function counter() {
  const el = viewer().querySelector<HTMLElement>("p[tabindex='-1']");
  if (!el) throw new Error("no counter");
  return el;
}

function viewer(): HTMLDialogElement {
  const dialog = screen.getByRole("dialog", { name: "Photo viewer", hidden: true });
  if (!(dialog instanceof HTMLDialogElement)) throw new Error("the viewer isn't a <dialog>");
  return dialog;
}

async function openTile(name: RegExp | string) {
  await act(async () => {
    fireEvent.click(within(grid()).getByRole("button", { name }));
  });
  await advance(0);
  return viewer();
}

async function chooseFromPhotoOptions(item: string) {
  await act(async () => {
    fireEvent.click(within(viewer()).getByRole("button", { name: "Photo options", hidden: true }));
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("menuitem", { name: item, hidden: true }));
  });
  await advance(0);
}

describe("EventAlbum — loading and states", () => {
  it("loads the newest photos as a grid of buttons named by caption or place, with the event's meta and notice", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum.mockResolvedValue(albumPage(three()));
    await renderAlbum();
    expect(screen.getByRole("heading", { level: 1, name: "Photos" })).toHaveFocus();
    expect(screen.getByText("Neon Static · Sat 14 Nov · 3 photos")).toBeInTheDocument();
    expect(screen.getByText(/For people at this event\. Ask before you post someone\. Photos are deleted on Sat 13 Feb 2027\./)).toBeInTheDocument();
    const tiles = within(grid()).getAllByRole("button");
    expect(tiles.map((t) => t.getAttribute("aria-label"))).toEqual([
      "Doors at 8, added by Jo",
      "Photo 2 of 3, added by you",
      "Photo 3 of 3, added by Mia T.",
    ]);
    expect(within(tiles[1]).getByRole("img")).toHaveAttribute("alt", "Photo by you");
    expect(within(tiles[0]).getByRole("img")).toHaveAttribute("src", "https://r2.example/p3/thumb.webp");
    expect(screen.getByText("That’s every photo.")).toBeInTheDocument();
    expect(api.getEventAlbum).toHaveBeenCalledWith(EVENT_ID, getToken, {});
  });

  it("while loading: a static skeleton, busy, saying so", async () => {
    api.getEventChat.mockReturnValue(new Promise(() => undefined));
    await renderAlbum();
    expect(screen.getByText("Loading photos")).toBeInTheDocument();
    expect(screen.getByText("Loading photos").closest("[aria-busy='true']")).not.toBeNull();
  });

  it("an empty album says so, and invites photos while they can be added", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum.mockResolvedValue(albumPage([]));
    await renderAlbum();
    expect(screen.getByText("No photos yet")).toHaveClass("sr-only");
    expect(screen.getByText("Add yours during or after the event.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add photos" })).toBeInTheDocument();
  });

  it("an error says so with Try again, which loads it", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum.mockRejectedValueOnce(new ApiError(500, "boom")).mockResolvedValue(albumPage(three()));
    await renderAlbum();
    expect(screen.getByRole("heading", { name: "Couldn’t load the photos" })).toHaveFocus();
    expect(screen.getByText("Something went wrong. Try again.").closest("[role='alert']")).not.toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    });
    await advance(0);
    expect(grid()).toBeInTheDocument();
  });

  it("an expired session: sign in again right there, then it loads", async () => {
    api.getEventChat.mockRejectedValueOnce(new ApiError(401, "expired")).mockResolvedValue(state());
    api.getEventAlbum.mockResolvedValue(albumPage(three()));
    await renderAlbum();
    expect(screen.getByRole("heading", { name: "Your session has expired" })).toBeInTheDocument();
    await act(async () => reauth.signIn());
    await advance(0);
    expect(grid()).toBeInTheDocument();
  });

  it("not in the chat: a way to join it, never a broken album", async () => {
    api.getEventChat.mockResolvedValue(state({ member: false, canJoin: true, chatMemberId: undefined }));
    await renderAlbum();
    expect(screen.getByRole("link", { name: "Join to add photos" })).toHaveAttribute("href", "/messages/events/e1?event=neon-static");
    expect(api.getEventAlbum).not.toHaveBeenCalled();
  });

  it("off by the host, for a member: says so (the host still sees them)", async () => {
    api.getEventChat.mockResolvedValue(state({}, summary({ enabled: false })));
    await renderAlbum();
    expect(screen.getByRole("heading", { name: "Photos are off for this event" })).toBeInTheDocument();
    expect(screen.getByText("The host has turned them off.")).toBeInTheDocument();
    expect(api.getEventAlbum).not.toHaveBeenCalled();
  });

  it("no album on the server (switched off, or not set up): not available, nothing else called", async () => {
    api.getEventChat.mockResolvedValue(state({}, null));
    await renderAlbum();
    expect(screen.getByRole("heading", { name: "Photos aren’t available right now" })).toBeInTheDocument();
    expect(api.getEventAlbum).not.toHaveBeenCalled();
  });

  it("with the uploads flag off there's no Add photos, though photos show", async () => {
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM", "");
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum.mockResolvedValue(albumPage(three()));
    await renderAlbum();
    expect(grid()).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add photos" })).toBeNull();
  });

  it("checks every minute for new photos and removals, adding and dropping them", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum
      .mockResolvedValueOnce(albumPage(three()))
      .mockResolvedValueOnce(albumPage([photo(4, JO)], { removedSince: ["p1"], nextAfter: 4, album: undefined }));
    await renderAlbum();
    await advance(60_000);
    expect(api.getEventAlbum).toHaveBeenLastCalledWith(EVENT_ID, getToken, { after: 3, since: expect.any(String) });
    const labels = within(grid()).getAllByRole("button").map((t) => t.getAttribute("aria-label"));
    expect(labels[0]).toMatch(/added by Jo$/);
    expect(labels).toHaveLength(3);
    expect(within(grid()).queryByRole("button", { name: /added by Mia T\./ })).toBeNull();
  });

  it("Load more photos reads the page before the last, focuses the first new one and says how many", async () => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum
      .mockResolvedValueOnce(albumPage([photo(5), photo(4)], { hasMore: true, album: summary({ photoCount: 5 }) }))
      .mockResolvedValueOnce(albumPage([photo(3, JO), photo(2), photo(1)], { album: undefined }));
    await renderAlbum();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load more photos" }));
    });
    await advance(0);
    expect(api.getEventAlbum).toHaveBeenLastCalledWith(EVENT_ID, getToken, { before: 4 });
    expect(within(grid()).getAllByRole("button")).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Photo 3 of 5, added by Jo" })).toHaveFocus();
    expect(status()).toContain("3 photos more loaded.");
  });
});

describe("EventAlbum — the viewer", () => {
  beforeEach(() => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum.mockResolvedValue(albumPage(three()));
  });

  it("opens on the tile with the counter focused; arrows page and say where; Escape gives focus back to the tile", async () => {
    await renderAlbum();
    const dialog = await openTile("Photo 2 of 3, added by you");
    expect(dialog).toHaveAttribute("open");
    expect(counter()).toHaveTextContent("2 of 3");
    expect(counter()).toHaveFocus();
    expect(within(dialog).getByRole("img", { name: "Photo by you", hidden: true })).toHaveAttribute("src", "https://r2.example/p2/full.jpg");
    expect(within(dialog).getByText(/^Added by you · /)).toBeInTheDocument();

    await act(async () => {
      fireEvent.keyDown(dialog, { key: "ArrowRight" });
    });
    expect(counter()).toHaveTextContent("3 of 3");
    expect(status()).toContain("3 of 3");
    // At the end: Next stays focusable, marked disabled, and says so.
    const last = within(dialog).getByRole("button", { name: "Last photo", hidden: true });
    expect(last).toHaveAttribute("aria-disabled", "true");
    await act(async () => {
      fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    });
    await act(async () => {
      fireEvent.keyDown(dialog, { key: "ArrowLeft" });
    });
    expect(counter()).toHaveTextContent("1 of 3");
    expect(within(dialog).getByRole("button", { name: "First photo", hidden: true })).toHaveAttribute("aria-disabled", "true");
    expect(within(dialog).getByText("Doors at 8")).toBeInTheDocument();

    // Escape: the native dialog closes itself.
    await act(async () => {
      dialog.close();
    });
    await advance(0);
    expect(dialog).not.toHaveAttribute("open");
    expect(screen.getByRole("button", { name: "Doors at 8, added by Jo" })).toHaveFocus();
  });

  it("?photo= opens the viewer on that photo", async () => {
    await renderAlbum({ initialPhotoId: "p1" });
    expect(viewer()).toHaveAttribute("open");
    expect(counter()).toHaveTextContent("3 of 3");
  });

  it("Download gets the JSON link and starts it with its file name", async () => {
    api.getAlbumPhotoDownload.mockResolvedValue({ url: "https://r2.example/dl", filename: "sheltuh-neon-static-3.jpg", expiresAt: "" });
    const clicks: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function click(this: HTMLAnchorElement) {
      clicks.push(this);
    });
    await renderAlbum();
    const dialog = await openTile("Doors at 8, added by Jo");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Download", hidden: true }));
    });
    await advance(0);
    expect(api.getAlbumPhotoDownload).toHaveBeenCalledWith(EVENT_ID, "p3", getToken);
    expect(clicks).toHaveLength(1);
    expect(clicks[0].href).toBe("https://r2.example/dl");
    expect(clicks[0].download).toBe("sheltuh-neon-static-3.jpg");
    expect(within(dialog).getByRole("button", { name: "Downloaded", hidden: true })).toBeInTheDocument();
  });

  it("a failed download says why", async () => {
    api.getAlbumPhotoDownload.mockRejectedValue(new ApiError(429, "slow"));
    await renderAlbum();
    const dialog = await openTile("Doors at 8, added by Jo");
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Download", hidden: true }));
    });
    await advance(0);
    const alerts = screen.getAllByRole("alert", { hidden: true }).map((a) => a.textContent);
    expect(alerts.join(" ")).toContain("You’re looking at photos very often. Try again in a few minutes.");
  });

  it("Report photo: a reason is required; “I’m in it” hides it and says so; Done moves on to the next", async () => {
    api.reportAlbumPhoto.mockResolvedValue({ reportId: "r1", createdAt: "" });
    await renderAlbum();
    await openTile("Doors at 8, added by Jo");
    await chooseFromPhotoOptions("Report photo");
    const sheet = screen.getByRole("dialog", { name: "Report photo", hidden: true });
    expect(within(sheet).getAllByRole("radio", { hidden: true }).map((r) => r.closest("label")?.textContent)).toEqual([
      "I’m in it and want it removed",
      "Involves someone under 18",
      "Nudity or sexual content",
      "Harassment or bullying",
      "Spam or a scam",
      "Something else",
    ]);
    expect(within(sheet).getByText("We won’t tell Jo. If someone is in danger, call 000.")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Send report", hidden: true }));
    });
    expect(within(sheet).getByText("Choose a reason.")).toBeInTheDocument();
    fireEvent.click(within(sheet).getByRole("radio", { name: "I’m in it and want it removed", hidden: true }));
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Send report", hidden: true }));
    });
    await advance(0);
    expect(api.reportAlbumPhoto).toHaveBeenCalledWith({ albumPhotoId: "p3", reason: "includes_me" }, getToken);
    const done = screen.getByRole("dialog", { name: "Thanks for reporting it", hidden: true });
    expect(within(done).getByText(/^Thanks\. The photo is hidden while we review it\./)).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(done).getByRole("button", { name: "Done", hidden: true }));
    });
    await advance(0);
    expect(within(grid()).queryByRole("button", { name: /Doors at 8/ })).toBeNull();
    expect(counter()).toHaveTextContent("1 of 2");
    expect(counter()).toHaveFocus();
    expect(within(viewer()).getByText(/^Added by you/)).toBeInTheDocument();
  });

  it("a report for another reason keeps the photo (Sheltüh reviews it)", async () => {
    api.reportAlbumPhoto.mockResolvedValue({ reportId: "r1", createdAt: "" });
    await renderAlbum();
    await openTile("Doors at 8, added by Jo");
    await chooseFromPhotoOptions("Report photo");
    const sheet = screen.getByRole("dialog", { name: "Report photo", hidden: true });
    fireEvent.click(within(sheet).getByRole("radio", { name: "Spam or a scam", hidden: true }));
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Send report", hidden: true }));
    });
    await advance(0);
    expect(screen.getByText("We’ll review it. You can also block Jo.")).toBeInTheDocument();
  });

  it("your own photo: Delete photo only; it asks first, then it's gone for everyone", async () => {
    api.deleteAlbumPhoto.mockResolvedValue(undefined);
    await renderAlbum();
    await openTile("Photo 2 of 3, added by you");
    await act(async () => {
      fireEvent.click(within(viewer()).getByRole("button", { name: "Photo options", hidden: true }));
    });
    expect(screen.getAllByRole("menuitem", { hidden: true }).map((m) => m.textContent)).toEqual(["Delete photo"]);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Delete photo", hidden: true }));
    });
    const confirm = screen.getByRole("dialog", { name: "Delete this photo?", hidden: true });
    expect(within(confirm).getByText("It’s removed for everyone.")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Delete", hidden: true }));
    });
    await advance(0);
    expect(api.deleteAlbumPhoto).toHaveBeenCalledWith(EVENT_ID, "p2", getToken);
    expect(within(grid()).getAllByRole("button")).toHaveLength(2);
    expect(counter()).toHaveTextContent("2 of 2");
    // Focus goes to the counter (the menu's button went with the sheet, the photo with the delete).
    expect(counter()).toHaveFocus();
    expect(status()).toContain("Photo deleted.");
    expect(screen.getByText("Neon Static · Sat 14 Nov · 2 photos")).toBeInTheDocument();
  });
});

describe("EventAlbum — the host", () => {
  beforeEach(() => {
    api.getEventChat.mockResolvedValue(state({ isHost: true, chatMemberId: "host" }));
    api.getEventAlbum.mockResolvedValue(albumPage([photo(3, JO, { hidden: true }), photo(2, ME), photo(1)]));
  });

  it("a hidden photo's tile shows no picture, says Hidden, and opens with Unhide", async () => {
    api.unhideAlbumPhoto.mockResolvedValue(undefined);
    await renderAlbum();
    const tile = within(grid()).getByRole("button", { name: "Photo 1 of 3, added by Jo, hidden from members" });
    expect(within(tile).queryByRole("img")).toBeNull();
    expect(within(tile).getByText("Hidden")).toBeInTheDocument();
    const dialog = await openTile("Photo 1 of 3, added by Jo, hidden from members");
    expect(within(dialog).getByText("Hidden from members.")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Unhide", hidden: true }));
    });
    await advance(0);
    expect(api.unhideAlbumPhoto).toHaveBeenCalledWith(EVENT_ID, "p3", {}, getToken);
    expect(within(dialog).queryByText("Hidden from members.")).toBeNull();
    expect(status()).toContain("Photo unhidden.");
    // The Unhide button went with the mark: focus is on Photo options.
    expect(within(dialog).getByRole("button", { name: "Photo options", hidden: true })).toHaveFocus();
  });

  it("hides someone's photo at once from Photo options, and keeps it (marked) when a poll lists it as removed", async () => {
    api.hideAlbumPhoto.mockResolvedValue(undefined);
    api.getEventAlbum
      .mockResolvedValueOnce(albumPage([photo(3, JO, { hidden: true }), photo(2, ME), photo(1)]))
      .mockResolvedValue(albumPage([], { removedSince: ["p1"], album: undefined }));
    await renderAlbum();
    await openTile("Photo 3 of 3, added by Mia T.");
    await act(async () => {
      fireEvent.click(within(viewer()).getByRole("button", { name: "Photo options", hidden: true }));
    });
    expect(screen.getAllByRole("menuitem", { hidden: true }).map((m) => m.textContent)).toEqual(["Hide photo", "Report photo"]);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Hide photo", hidden: true }));
    });
    await advance(0);
    expect(api.hideAlbumPhoto).toHaveBeenCalledWith(EVENT_ID, "p1", {}, getToken);
    expect(within(viewer()).getByText("Hidden from members.")).toBeInTheDocument();
    expect(within(viewer()).getByText("You hid it.")).toBeInTheDocument();
    await act(async () => viewer().close());
    await advance(60_000);
    expect(within(grid()).getByRole("button", { name: "Photo 3 of 3, added by Mia T., hidden from members" })).toBeInTheDocument();
  });

  it("Album options has the host's Photos on switch", async () => {
    api.setEventAlbumSettings.mockResolvedValue({ eventId: EVENT_ID, enabled: false, locked: false });
    await renderAlbum();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "More album options" }));
    });
    expect(screen.getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Album settings", "Community rules"]);
    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Album settings" }));
    });
    const sheet = screen.getByRole("dialog", { name: "Album settings", hidden: true });
    const toggle = within(sheet).getByRole("switch", { name: "Photos on", hidden: true });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await act(async () => {
      fireEvent.click(toggle);
    });
    await advance(0);
    expect(api.setEventAlbumSettings).toHaveBeenCalledWith(EVENT_ID, false, getToken);
    expect(within(sheet).getByRole("switch", { name: "Photos on", hidden: true })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Photos are off. People in the chat can’t see or add them.")).toBeInTheDocument();
  });
});

describe("EventAlbum — adding photos", () => {
  function pick(files: File[]) {
    const input = document.querySelector<HTMLInputElement>("input[type='file']");
    if (!input) throw new Error("no file input");
    Object.defineProperty(input, "files", { configurable: true, value: files });
    fireEvent.change(input);
  }
  const jpeg = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "image/jpeg" });

  beforeEach(() => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum.mockResolvedValue(albumPage(three()));
    let n = 0;
    api.createAlbumUpload.mockImplementation(async () => {
      n += 1;
      return { uploadId: `u${n}`, url: `https://r2.example/staged/${n}`, headers: { "content-type": "image/jpeg" }, expiresAt: "", maxBytes: 8 };
    });
    api.putAlbumUploadWithProgress.mockResolvedValue(undefined);
    let seq = 3;
    api.addAlbumPhoto.mockImplementation(async (_eventId: string, { caption }: { uploadId: string; caption?: string }) => {
      seq += 1;
      return photo(seq, ME, caption ? { caption } : {});
    });
  });

  it("the picker takes JPEG, PNG, WebP (and HEIC, to say why not); the review adds captions; the tray shows progress; new photos lead the grid", async () => {
    await renderAlbum();
    const input = document.querySelector<HTMLInputElement>("input[type='file']");
    expect(input).toHaveAttribute("accept", "image/jpeg,image/png,image/webp,image/heic,image/heif");
    expect(input).toHaveAttribute("multiple");
    const click = vi.spyOn(input as HTMLInputElement, "click").mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole("button", { name: "Add photos" }));
    expect(click).toHaveBeenCalled();

    const sent: (() => void)[] = [];
    api.putAlbumUploadWithProgress.mockImplementation(
      (_upload: unknown, _blob: Blob, { onProgress }: { onProgress: (f: number) => void }) =>
        new Promise<void>((resolve) => {
          onProgress(0.5);
          sent.push(resolve);
        }),
    );
    await act(async () => pick([jpeg("a.jpg"), jpeg("b.jpg")]));
    const review = screen.getByRole("dialog", { name: "Add 2 photos", hidden: true });
    expect(within(review).getByText("People at this event can see and save these. Only add photos you took.")).toBeInTheDocument();
    const caption = within(review).getByRole("textbox", { name: /Caption \(optional\)\s*for photo 1/, hidden: true });
    fireEvent.change(caption, { target: { value: "Front row\nat 9" } });
    expect(caption).toHaveValue("Front row at 9");
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: "Add 2 photos", hidden: true }));
    });
    await advance(0);
    // On its way: the tray takes focus, says how many, and its bar is read as done of total.
    expect(status()).toContain("Adding 2 photos.");
    const tray = screen.getByRole("region", { name: "Adding 2 photos" });
    expect(tray).toHaveFocus();
    expect(within(tray).getByText("0 done")).toBeInTheDocument();
    expect(within(tray).getByRole("progressbar")).toHaveAttribute("aria-valuetext", "0 of 2");
    expect(within(tray).getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    await act(async () => {
      for (const resolve of sent) resolve();
    });
    await advance(0);
    expect(api.createAlbumUpload).toHaveBeenCalledWith(EVENT_ID, { contentType: "image/jpeg", sizeBytes: 5 }, getToken);
    expect(api.addAlbumPhoto).toHaveBeenCalledWith(EVENT_ID, { uploadId: "u1", caption: "Front row at 9" }, getToken);
    expect(screen.getByRole("heading", { name: "2 photos added" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "2 photos added" })).toHaveAttribute("aria-valuetext", "2 of 2");
    expect(status()).toContain("2 photos added.");
    const tiles = within(grid()).getAllByRole("button");
    expect(tiles).toHaveLength(5);
    expect(tiles.slice(0, 2).map((t) => t.getAttribute("aria-label"))).toEqual(["Photo 1 of 5, added by you", "Front row at 9, added by you"]);
    // The tray folds away after 4 s; focus that was in it goes to Add photos.
    expect(screen.getByRole("region", { name: "2 photos added" })).toHaveFocus();
    await advance(4_000);
    expect(screen.queryByRole("heading", { name: "2 photos added" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add photos" })).toHaveFocus();
  });

  it("more picked than can be added: the first ones, saying so", async () => {
    api.getEventAlbum.mockResolvedValue(albumPage(three(), { album: summary({ uploadsLeft: 2 }) }));
    await renderAlbum();
    await act(async () => pick([jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]));
    const review = screen.getByRole("dialog", { name: "Add 2 photos", hidden: true });
    expect(within(review).getByText("Only the first 2 are added. Add the rest after these.")).toBeInTheDocument();
    // Removing one, then the other, closes it (focus back on Add photos).
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: /^Remove photo 1,/, hidden: true }));
    });
    expect(screen.getByRole("dialog", { name: "Add 1 photo", hidden: true })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: /^Remove photo 1,/, hidden: true }));
    });
    await advance(0);
    expect(review).not.toHaveAttribute("open");
    expect(screen.getByRole("button", { name: "Add photos" })).toHaveFocus();
  });

  it("nothing left of their 30: no picker, the tap says why", async () => {
    api.getEventAlbum.mockResolvedValue(albumPage(three(), { album: summary({ yourPhotoCount: 30, uploadsLeft: 0, canUpload: false }) }));
    await renderAlbum();
    const input = document.querySelector<HTMLInputElement>("input[type='file']") as HTMLInputElement;
    const click = vi.spyOn(input, "click").mockImplementation(() => undefined);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add photos" }));
    });
    expect(click).not.toHaveBeenCalled();
    expect(screen.getAllByText("You’ve added 30 photos, the most for one event.").length).toBeGreaterThan(0);
  });

  it("a failed photo is listed under Details with its reason and its own Try again; a HEIC says what to do", async () => {
    const { AlbumPhotoPrepError } = await import("@/lib/event-album-failures");
    api.shrinkPhoto.mockImplementation(async (file: File) => {
      if (file.name.endsWith(".heic")) throw new AlbumPhotoPrepError("heic");
      return new Blob(["x"]);
    });
    api.putAlbumUploadWithProgress.mockRejectedValueOnce(new ApiError(0, "offline")).mockResolvedValue(undefined);
    await renderAlbum();
    await act(async () => pick([jpeg("a.jpg"), new File([new Uint8Array([9])], "IMG_1.heic", { type: "image/heic" })]));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add 2 photos", hidden: true }));
    });
    await advance(0);
    expect(screen.getByText("2 couldn’t be added.", { selector: "p" })).toBeInTheDocument();
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts.join(" ")).toContain("2 couldn’t be added.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Details" }));
    });
    expect(screen.getByText("Couldn’t upload. Check your connection.")).toBeInTheDocument();
    expect(screen.getByText("This browser can’t open HEIC photos. Save it as a JPEG, then add it.")).toBeInTheDocument();
    // Only the network failure can be tried again.
    const retries = screen.getAllByRole("button", { name: /^Try again, Photo \d, / });
    expect(retries).toHaveLength(1);
    await act(async () => {
      fireEvent.click(retries[0]);
    });
    await advance(0);
    expect(api.addAlbumPhoto).toHaveBeenCalledTimes(1);
    expect(screen.getByText("1 couldn’t be added.", { selector: "p" })).toBeInTheDocument();
  });

  it("the daily limit and the album's cap stop the batch with their words", async () => {
    api.addAlbumPhoto.mockRejectedValue(new ApiError(429, "slow"));
    await renderAlbum();
    await act(async () => pick([jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add 3 photos", hidden: true }));
    });
    await advance(0);
    expect(screen.getByText("3 couldn’t be added.", { selector: "p" })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Details" }));
    });
    expect(screen.getAllByText("Too many uploads today. Try again tomorrow.")).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("adds in React's strict mode too (effects mounted twice, as in development)", async () => {
    await renderAlbum({}, true);
    await act(async () => pick([jpeg("a.jpg")]));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add 1 photo", hidden: true }));
    });
    await advance(0);
    expect(api.addAlbumPhoto).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("heading", { name: "1 photo added" })).toBeInTheDocument();
  });

  it("an expired session while adding: sign in again in the tray, and the photos go", async () => {
    api.addAlbumPhoto.mockRejectedValueOnce(new ApiError(401, "expired"));
    await renderAlbum();
    await act(async () => pick([jpeg("a.jpg")]));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add 1 photo", hidden: true }));
    });
    await advance(0);
    expect(screen.getByText("Your session has expired. Sign in again to add your photos: they’re still here.")).toBeInTheDocument();
    await act(async () => reauth.signIn());
    await advance(0);
    expect(screen.getByRole("heading", { name: "1 photo added" })).toBeInTheDocument();
  });
});

describe("EventAlbum — review fixes", () => {
  function pick(files: File[]) {
    const input = document.querySelector<HTMLInputElement>("input[type='file']");
    if (!input) throw new Error("no file input");
    Object.defineProperty(input, "files", { configurable: true, value: files });
    fireEvent.change(input);
  }
  const jpeg = (name: string) => new File([new Uint8Array([1, 2, 3])], name, { type: "image/jpeg" });

  beforeEach(() => {
    api.getEventChat.mockResolvedValue(state());
    api.getEventAlbum.mockResolvedValue(albumPage(three()));
  });

  it("the album's More button is named so it contains its visible word", async () => {
    await renderAlbum();
    const more = screen.getByRole("button", { name: "More album options" });
    expect(more).toHaveTextContent("More");
  });

  it("H3: deleting a photo under review says so in the sheet, and the photo stays", async () => {
    api.deleteAlbumPhoto.mockRejectedValue(new ApiError(409, "x", undefined, { code: "under_review" }));
    await renderAlbum();
    await openTile("Photo 2 of 3, added by you");
    await chooseFromPhotoOptions("Delete photo");
    const confirm = screen.getByRole("dialog", { name: "Delete this photo?", hidden: true });
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Delete", hidden: true }));
    });
    await advance(0);
    expect(within(confirm).getByText("It’s under review, so it can’t be deleted yet.")).toBeInTheDocument();
    expect(within(grid()).getAllByRole("button")).toHaveLength(3);
  });

  it("deleting your own photo when their 30 was full lets them add again", async () => {
    api.getEventAlbum.mockResolvedValue(albumPage(three(), { album: summary({ yourPhotoCount: 30, uploadsLeft: 0, canUpload: false }) }));
    api.deleteAlbumPhoto.mockResolvedValue(undefined);
    await renderAlbum();
    const input = document.querySelector<HTMLInputElement>("input[type='file']") as HTMLInputElement;
    const click = vi.spyOn(input, "click").mockImplementation(() => undefined);
    await openTile("Photo 2 of 3, added by you");
    await chooseFromPhotoOptions("Delete photo");
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog", { name: "Delete this photo?", hidden: true })).getByRole("button", { name: "Delete", hidden: true }));
    });
    await advance(0);
    await act(async () => viewer().close());
    await advance(0);
    fireEvent.click(screen.getByRole("button", { name: "Add photos" }));
    expect(click).toHaveBeenCalled();
  });

  it("H1: a poll that reads several pages drops the removals listed on every page", async () => {
    api.getEventAlbum
      .mockResolvedValueOnce(albumPage(three()))
      .mockResolvedValueOnce(albumPage([photo(4, JO)], { hasMore: true, nextAfter: 4, removedSince: ["p1"], album: undefined }))
      .mockResolvedValueOnce(albumPage([photo(5, JO)], { nextAfter: 5, removedSince: ["p2"], album: undefined }));
    await renderAlbum();
    await advance(60_000);
    const calls = api.getEventAlbum.mock.calls.slice(1).map((c) => c[2]);
    expect(calls).toEqual([
      { after: 3, since: expect.any(String) },
      { after: 4, since: calls[0].since },
    ]);
    expect(within(grid()).getAllByRole("button").map((t) => t.getAttribute("data-photo-id"))).toEqual(["p5", "p4", "p3"]);
  });

  it("H2: an image that doesn't load reads its links again; a tap on a failed tile tries again with them", async () => {
    await renderAlbum();
    // The page read again (everything from p3 down): p3's link is new.
    api.getEventAlbum.mockResolvedValue(
      albumPage([photo(3, JO, { caption: "Doors at 8", thumbUrl: "https://r2.example/p3/thumb.webp?fresh" }), photo(2, ME), photo(1)], { album: undefined }),
    );
    const tile = within(grid()).getByRole("button", { name: "Doors at 8, added by Jo" });
    await act(async () => {
      fireEvent.error(within(tile).getByRole("img"));
    });
    await advance(0);
    expect(api.getEventAlbum).toHaveBeenLastCalledWith(EVENT_ID, getToken, { before: 4 });
    expect(within(grid()).getByRole("button", { name: "Doors at 8, added by Jo" }).querySelector("img")).toHaveAttribute(
      "src",
      "https://r2.example/p3/thumb.webp?fresh",
    );

    // The viewer's photo failing asks too (after the refresh gap), and a tap on a failed tile always does.
    api.getEventAlbum.mockClear();
    const fresh = within(grid()).getByRole("button", { name: "Doors at 8, added by Jo" });
    await act(async () => {
      fireEvent.error(within(fresh).getByRole("img"));
    });
    await act(async () => {
      fireEvent.click(within(grid()).getByRole("button", { name: "Doors at 8, added by Jo" }));
    });
    await advance(15_000);
    expect(api.getEventAlbum).toHaveBeenCalledWith(EVENT_ID, getToken, { before: 4 });
    const dialog = await openTile("Photo 2 of 3, added by you");
    api.getEventAlbum.mockClear();
    await act(async () => {
      fireEvent.error(within(dialog).getByRole("img", { name: "Photo by you", hidden: true }));
    });
    await advance(15_000);
    expect(api.getEventAlbum).toHaveBeenCalledWith(EVENT_ID, getToken, { before: 3 });
  });

  it("Load more failing: the button stays (busy while reading), the failure is an alert, and Try again reads it", async () => {
    api.getEventAlbum
      .mockResolvedValueOnce(albumPage([photo(5), photo(4)], { hasMore: true, album: summary({ photoCount: 5 }) }))
      .mockRejectedValueOnce(new ApiError(500, "boom"))
      .mockResolvedValueOnce(albumPage([photo(3, JO), photo(2), photo(1)], { album: undefined }));
    await renderAlbum();
    const button = screen.getByRole("button", { name: "Load more photos" });
    button.focus();
    await act(async () => {
      fireEvent.click(button);
    });
    await advance(0);
    const again = screen.getByRole("button", { name: "Try again" });
    expect(again).toBe(button);
    expect(again).toHaveFocus();
    const alert = screen.getAllByRole("alert").find((a) => a.textContent?.includes("Couldn’t load more photos."));
    expect(alert).toBeDefined();
    await act(async () => {
      fireEvent.click(again);
    });
    await advance(0);
    expect(within(grid()).getAllByRole("button")).toHaveLength(5);
    expect(screen.queryByText(/Couldn’t load more photos/)).toBeNull();
  });

  it("offline and can't-reach lines are a polite status", async () => {
    api.getEventAlbum.mockResolvedValueOnce(albumPage(three())).mockRejectedValue(new ApiError(0, "no answer"));
    await renderAlbum();
    await advance(60_000);
    const line = screen.getByText("Can’t reach Sheltüh. Trying again.");
    expect(line).toHaveAttribute("role", "status");
  });

  it("asks before the page closes while photos are going, and says to keep it open", async () => {
    api.createAlbumUpload.mockResolvedValue({ uploadId: "u1", url: "x", headers: {}, expiresAt: "", maxBytes: 8 });
    api.putAlbumUploadWithProgress.mockReturnValue(new Promise(() => undefined));
    api.shrinkPhoto.mockImplementation(async () => new Blob(["x"]));
    await renderAlbum();
    await act(async () => pick([jpeg("a.jpg")]));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add 1 photo", hidden: true }));
    });
    await advance(0);
    expect(screen.getByText("Keep this page open until they’re added.")).toBeInTheDocument();
    const before = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(true);

    // Cancel: said, and focus to Add photos as the tray goes.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
    await advance(0);
    expect(status()).toContain("Cancelled.");
    expect(screen.getByRole("button", { name: "Add photos" })).toHaveFocus();
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it("the review: rows named with their file; Remove moves focus to the next caption, else the previous Remove", async () => {
    await renderAlbum();
    await act(async () => pick([jpeg("a.jpg"), jpeg("b.jpg"), jpeg("c.jpg")]));
    const review = screen.getByRole("dialog", { name: "Add 3 photos", hidden: true });
    expect(within(review).getByRole("textbox", { name: /Caption \(optional\)\s*for photo 2, b\.jpg/, hidden: true })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: "Remove photo 1, a.jpg", hidden: true }));
    });
    expect(within(review).getByRole("textbox", { name: /for photo 1, b\.jpg/, hidden: true })).toHaveFocus();
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: "Remove photo 2, c.jpg", hidden: true }));
    });
    expect(within(review).getByRole("button", { name: "Remove photo 1, b.jpg", hidden: true })).toHaveFocus();
  });

  it("closing the review with a caption typed asks first", async () => {
    await renderAlbum();
    await act(async () => pick([jpeg("a.jpg")]));
    const review = screen.getByRole("dialog", { name: "Add 1 photo", hidden: true });
    fireEvent.change(within(review).getByRole("textbox", { hidden: true }), { target: { value: "Front row" } });
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: "Close", hidden: true }));
    });
    expect(review).toHaveAttribute("open");
    expect(within(review).getByRole("heading", { name: "Discard your captions?", hidden: true })).toHaveFocus();
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: "Keep editing", hidden: true }));
    });
    expect(within(review).getByRole("textbox", { hidden: true })).toHaveValue("Front row");
    // Escape asks too; Discard closes it.
    await act(async () => {
      fireEvent(review, new Event("cancel", { cancelable: true }));
    });
    await act(async () => {
      fireEvent.click(within(review).getByRole("button", { name: "Discard", hidden: true }));
    });
    await advance(0);
    expect(review).not.toHaveAttribute("open");
    expect(screen.getByRole("button", { name: "Add photos" })).toHaveFocus();
  });

  it("after reporting someone's photo, Block is offered; blocking takes their photos away", async () => {
    api.reportAlbumPhoto.mockResolvedValue({ reportId: "r1", createdAt: "" });
    api.blockMember.mockResolvedValue({});
    await renderAlbum();
    await openTile("Doors at 8, added by Jo");
    await chooseFromPhotoOptions("Report photo");
    const sheet = screen.getByRole("dialog", { name: "Report photo", hidden: true });
    fireEvent.click(within(sheet).getByRole("radio", { name: "Spam or a scam", hidden: true }));
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Send report", hidden: true }));
    });
    await advance(0);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Block Jo", hidden: true }));
    });
    const confirm = screen.getByRole("dialog", { name: "Block Jo?", hidden: true });
    await act(async () => {
      fireEvent.click(within(confirm).getByRole("button", { name: "Block", hidden: true }));
    });
    await advance(0);
    expect(api.blockMember).toHaveBeenCalledWith({ chatMemberId: "jo" }, getToken);
    expect(within(grid()).queryByRole("button", { name: /added by Jo/ })).toBeNull();
    expect(counter()).toHaveTextContent("1 of 2");
    expect(counter()).toHaveFocus();
  });

  it("never offers to block the host; the host's photos carry the host mark", async () => {
    const HOST = { chatMemberId: "host", displayName: "Here & Now", isHost: true };
    api.getEventAlbum.mockResolvedValue(albumPage([photo(3, HOST), photo(2, ME), photo(1)]));
    api.reportAlbumPhoto.mockResolvedValue({ reportId: "r1", createdAt: "" });
    await renderAlbum();
    const dialog = await openTile("Photo 1 of 3, added by Here & Now");
    expect(within(dialog).getByText("From the host.")).toHaveClass("sr-only");
    expect(within(dialog).getByText("Host")).toBeInTheDocument();
    await chooseFromPhotoOptions("Report photo");
    const sheet = screen.getByRole("dialog", { name: "Report photo", hidden: true });
    fireEvent.click(within(sheet).getByRole("radio", { name: "Spam or a scam", hidden: true }));
    await act(async () => {
      fireEvent.click(within(sheet).getByRole("button", { name: "Send report", hidden: true }));
    });
    await advance(0);
    expect(screen.getByText("We’ll review it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Block/, hidden: true })).toBeNull();
  });
});
