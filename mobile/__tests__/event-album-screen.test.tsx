import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native";
import { AccessibilityInfo } from "react-native";
import { ApiError, type RequestOptions } from "~/api/client";
import AlbumRoute from "~/app/(fan)/album/[eventId]";
import PhotoRoute from "~/app/(fan)/album/photo";
import ChatRoute from "~/app/(fan)/chat/[eventId]";
import ReportRoute from "~/app/(fan)/people/report";
import { existingAlbum, forgetAlbumFeeds } from "~/fan/album/album-feed";
import { stopWatchingPhone } from "~/fan/album/phone-state";
import { forgetUploadQueues, type PhoneSteps } from "~/fan/album/upload-queue";
import { CommunityCard } from "~/fan/chat/CommunityCard";
import type { EventAlbumSummary, EventChatState, EventPhoto } from "~/shared";
import { eventId, fakeApi, publicEvent } from "./fan-fixtures";
import { fakeAuth } from "./fake-auth";
import { FanProviders, SIGNED_IN } from "./member-harness";

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: Record<string, string> = {};
jest.mock("expo-router", () => {
  const { useEffect } = jest.requireActual<typeof import("react")>("react");
  const router = { push: (href: unknown) => mockPush(href), navigate: jest.fn(), back: () => mockBack(), replace: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
  return {
    Stack: { Screen: () => null },
    useIsFocused: () => true,
    useRouter: () => router,
    useLocalSearchParams: () => mockParams,
    useNavigation: () => ({ getState: () => undefined }),
    useFocusEffect: (effect: () => void) => useEffect(() => effect(), [effect]),
  };
});
jest.mock("expo-haptics", () => ({ selectionAsync: jest.fn(async () => undefined) }));
jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));
let mockApi: ReturnType<typeof fakeApi>;
jest.mock("~/api/useApiClient", () => ({ useApiClient: () => mockApi }));

// The phone's parts (the system picker, the native uploader, the share sheet) as stand-ins.
const mockPick = jest.fn();
jest.mock("~/fan/album/pick-photos", () => ({ pickAlbumPhotos: (limit: number) => mockPick(limit) }));
let mockSteps: PhoneSteps;
const mockDiscard = jest.fn();
jest.mock("~/fan/album/upload-steps", () => ({ phoneUploadSteps: () => mockSteps, discardCopy: (uri: string) => mockDiscard(uri) }));
const mockShare = jest.fn();
jest.mock("~/fan/album/share-photo", () => ({ SHARE_KIND: "share", sharePhoto: (...args: unknown[]) => mockShare(...args), clearSharedPhotos: () => undefined }));

const EVENT = eventId(1);
const CHAT = `/events/${EVENT}/chat`;
const ALBUM = `/events/${EVENT}/album`;
const NOW = Date.parse("2026-11-14T09:00:00.000Z");

function summary(overrides: Partial<EventAlbumSummary> = {}): EventAlbumSummary {
  return {
    enabled: true,
    locked: false,
    uploadsOpenAt: "2026-11-14T07:00:00.000Z",
    uploadsCloseAt: "2026-11-17T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    photoCount: 3,
    yourPhotoCount: 1,
    uploadsLeft: 29,
    canUpload: true,
    ...overrides,
  };
}

function chatState(overrides: Partial<EventChatState> = {}, me: Partial<EventChatState["me"]> = {}): EventChatState {
  return {
    eventId: EVENT,
    enabled: true,
    locked: false,
    phase: "open",
    opensAt: "2026-11-13T06:00:00.000Z",
    postingClosesAt: "2026-11-15T10:00:00.000Z",
    deletesAt: "2027-02-12T10:00:00.000Z",
    memberCount: 128,
    album: summary(),
    ...overrides,
    me: { member: true, isHost: false, chatMemberId: eventId(501), canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0, ...me },
  };
}

const MIA = { chatMemberId: eventId(500), displayName: "Mia T.", isHost: false };
function photo(seq: number, overrides: Partial<EventPhoto> = {}): EventPhoto {
  return {
    photoId: eventId(3000 + seq),
    seq,
    width: 2048,
    height: 1536,
    addedAt: "2026-11-14T08:05:00.000Z",
    uploader: MIA,
    fromYou: false,
    thumbUrl: `https://r2.example/t${seq}`,
    fullUrl: `https://r2.example/f${seq}`,
    downloadUrl: `${ALBUM}/${eventId(3000 + seq)}/download`,
    ...overrides,
  };
}
const PHOTOS = [photo(3, { caption: "Front left" }), photo(2, { fromYou: true }), photo(1)];
const page = (items: EventPhoto[], album: EventAlbumSummary | null = summary({ photoCount: items.length })) => ({
  items,
  hasMore: false,
  removedSince: [],
  serverTime: "2026-11-14T09:00:00.000Z",
  ...(album ? { album } : {}),
});

type Route = (path: string, options: RequestOptions) => unknown;
/** What `extra` answers for a request the API answers with no content (204). */
const NO_CONTENT = Symbol("no content");
/** The API: the chat's state `state`, the album's photos `items`, and `extra` anything else first. */
function albumApi(items: EventPhoto[] = PHOTOS, state: EventChatState = chatState(), extra: Route = () => undefined) {
  mockApi = fakeApi((path, options) => {
    const answer = extra(path, options);
    if (answer === NO_CONTENT) return undefined;
    if (answer !== undefined) return answer;
    if (path === "/events/slug/event-1") return publicEvent(1, { title: "Neon Static" });
    if (path === "/profiles/me") return { displayName: "Alex", hasAvatar: false, suspended: false };
    if (path === "/favourites/ids") return { eventIds: [] };
    if (path === "/me/following/ids") return { organiserIds: [] };
    if (path === "/organisers/me") throw new ApiError(404, "Not found.");
    if (path === CHAT && !options.method) return state;
    if (path.startsWith(`${CHAT}/messages`)) return { items: [], nextAfter: 0, hasMore: false, removedSince: [], serverTime: "2026-11-14T09:00:00.000Z" };
    if (path.startsWith(`${CHAT}/read`)) return undefined;
    if ((path === ALBUM || path.startsWith(`${ALBUM}?`)) && !options.method) return page(items, state.album ? { ...state.album, photoCount: items.length } : null);
    throw new Error(`unexpected ${options.method ?? "GET"} ${path}`);
  });
  return mockApi;
}

const sent = () => mockApi.calls.filter((call) => call.options.method).map((call) => [call.options.method, call.path, call.options.body]);
const wrap = (node: React.ReactNode) => <FanProviders auth={fakeAuth(SIGNED_IN)}>{node}</FanProviders>;
const openAlbum = () => {
  mockParams = { eventId: EVENT, slug: "event-1" };
  return render(wrap(<AlbumRoute />));
};
const openViewer = async (photoId: string) => {
  mockParams = { eventId: EVENT, photoId, slug: "event-1" };
  const shown = await render(wrap(<PhotoRoute />));
  await fireEvent(await screen.findByTestId("photo-area"), "layout", { nativeEvent: { layout: { width: 390, height: 600, x: 0, y: 0 } } });
  return shown;
};

/** Steps that finish at once: each photo added as the next seq. */
function quickSteps(overrides: Partial<PhoneSteps> = {}): PhoneSteps & { added: unknown[] } {
  const added: unknown[] = [];
  let made = 0;
  return {
    added,
    prepare: async (picked) => ({ uri: picked.uri, size: 1000 }),
    create: async () => ({ uploadId: eventId(7000 + ++made), url: "https://r2.example/put", headers: {}, expiresAt: new Date(Date.now() + 900_000).toISOString(), maxBytes: 8_388_608 }),
    put: async (_upload, _uri, onProgress) => onProgress(1000),
    add: async (input) => {
      added.push(input);
      return photo(10 + added.length, { photoId: input.uploadId, fromYou: true, ...(input.caption ? { caption: input.caption } : {}) });
    },
    discard: () => undefined,
    ...overrides,
  };
}

let announce: jest.SpyInstance;
let queued: jest.SpyInstance;
const flags = { chat: process.env.EXPO_PUBLIC_EVENT_CHAT, album: process.env.EXPO_PUBLIC_EVENT_ALBUM };
beforeEach(() => {
  process.env.EXPO_PUBLIC_EVENT_CHAT = "1";
  process.env.EXPO_PUBLIC_EVENT_ALBUM = "1";
  jest.useFakeTimers({ now: NOW, doNotFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "setImmediate", "clearImmediate", "nextTick", "queueMicrotask", "requestAnimationFrame", "cancelAnimationFrame", "requestIdleCallback", "cancelIdleCallback", "hrtime", "performance"] });
  mockPush.mockClear();
  mockBack.mockClear();
  mockPick.mockReset();
  mockShare.mockReset();
  mockSteps = quickSteps();
  announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(() => undefined);
  queued = jest.spyOn(AccessibilityInfo, "announceForAccessibilityWithOptions").mockImplementation(() => undefined);
  jest.spyOn(AccessibilityInfo, "sendAccessibilityEvent").mockImplementation(() => undefined);
});
afterEach(() => {
  forgetUploadQueues();
  forgetAlbumFeeds();
  stopWatchingPhone();
  jest.useRealTimers();
  jest.restoreAllMocks();
  for (const [name, value] of [
    ["EXPO_PUBLIC_EVENT_CHAT", flags.chat],
    ["EXPO_PUBLIC_EVENT_ALBUM", flags.album],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});
const saidQueued = () => queued.mock.calls.map(([text]) => text as string);

describe("the album screen", () => {
  it("shows the title block and the grid, each tile labelled by its caption or place and who added it", async () => {
    albumApi();
    await openAlbum();
    expect(await screen.findByLabelText("Front left, added by Mia T.")).toBeTruthy();
    expect(screen.getByRole("header", { name: "Photos" })).toBeTruthy();
    expect(screen.getByText("Neon Static · 3 photos")).toBeTruthy();
    expect(screen.getByText("For people at this event. Ask before you post someone. Photos are deleted on 13 Feb.")).toBeTruthy();
    expect(screen.getByLabelText("Photo 2 of 3, added by you")).toBeTruthy();
    expect(screen.getByLabelText("Photo 3 of 3, added by Mia T.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add photos" })).toBeTruthy();
    expect(screen.getByText("That’s every photo.")).toBeTruthy();
  });

  it("opens the viewer from a tile", async () => {
    albumApi();
    await openAlbum();
    await fireEvent.press(await screen.findByLabelText("Front left, added by Mia T."));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/album/photo", params: { eventId: EVENT, photoId: eventId(3003), slug: "event-1" } });
  });

  it("a build without the album never asks for it, and says it isn't available", async () => {
    process.env.EXPO_PUBLIC_EVENT_ALBUM = "0";
    albumApi();
    await openAlbum();
    expect(await screen.findByText("Photos aren’t available")).toBeTruthy();
    expect(mockApi.calls.some((call) => call.path.startsWith(CHAT) || call.path.startsWith(ALBUM))).toBe(false);
  });

  it("someone not in the chat yet is sent to join it", async () => {
    albumApi(PHOTOS, chatState({ album: summary({ photoCount: null }) }, { member: false, canJoin: true, chatMemberId: undefined }));
    await openAlbum();
    await fireEvent.press(await screen.findByRole("button", { name: "Join to add photos" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/chat/[eventId]", params: { eventId: EVENT, slug: "event-1" } });
    expect(mockApi.calls.some((call) => call.path.startsWith(ALBUM))).toBe(false);
  });

  it("a member of an album the host switched off is told so", async () => {
    albumApi(PHOTOS, chatState({ album: summary({ enabled: false }) }));
    await openAlbum();
    expect(await screen.findByText("Photos are off for this event")).toBeTruthy();
    expect(screen.getByText("The host has turned them off.")).toBeTruthy();
  });

  it("says when there are no photos yet", async () => {
    albumApi([]);
    await openAlbum();
    expect(await screen.findByRole("header", { name: "No photos yet" })).toBeTruthy();
    expect(screen.getByText("Add yours during or after the event.")).toBeTruthy();
  });

  it("shows the flat skeleton while the photos load", async () => {
    albumApi(PHOTOS, chatState(), (path, options) => ((path === ALBUM || path.startsWith(`${ALBUM}?`)) && !options.method ? new Promise(() => undefined) : undefined));
    await openAlbum();
    expect(await screen.findByLabelText("Loading photos")).toBeTruthy();
  });

  it("a failed load says so, with Try again", async () => {
    let fail = true;
    albumApi(PHOTOS, chatState(), (path, options) => {
      if (fail && path === ALBUM && !options.method) throw new ApiError(500, "Something went wrong.");
      return undefined;
    });
    await openAlbum();
    expect(await screen.findByText("Couldn’t load the photos")).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Front left, added by Mia T.")).toBeTruthy();
  });

  it("the host sees a hidden photo as Hidden, and switches photos off in Album settings", async () => {
    albumApi([photo(2, { hidden: true }), photo(1)], chatState({}, { isHost: true }), (path, options) =>
      path === `${ALBUM}/settings` && options.method === "PUT" ? { eventId: EVENT, enabled: false, locked: false } : undefined,
    );
    await openAlbum();
    expect(await screen.findByLabelText("Photo 1 of 2, added by Mia T., hidden from members")).toBeTruthy();
    expect(screen.getByText("Hidden")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Album options" }));
    const photosOn = screen.getByRole("switch", { name: "Photos on" });
    expect(photosOn.props.accessibilityState.checked).toBe(true);
    await fireEvent.press(photosOn);
    await waitFor(() => expect(sent()).toContainEqual(["PUT", `${ALBUM}/settings`, { enabled: false }]));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Photos on" }).props.accessibilityState.checked).toBe(false));
  });

  it("a long press opens a photo's options; Report goes to the report page with the photo reasons, and a photo reported as you hides at once", async () => {
    albumApi(PHOTOS, chatState(), (path, options) => (path === "/reports" && options.method === "POST" ? { reportId: "r1" } : undefined));
    const shown = await openAlbum();
    await fireEvent(await screen.findByLabelText("Front left, added by Mia T."), "longPress");
    await fireEvent.press(screen.getByRole("button", { name: "Report photo" }));
    expect(mockPush).toHaveBeenCalledWith("/people/report");
    await shown.unmount();

    await render(wrap(<ReportRoute />));
    expect(screen.getByText("Report photo")).toBeTruthy();
    for (const reason of ["I’m in it and want it removed", "Involves someone under 18", "Nudity or sexual content", "Harassment or bullying", "Spam or a scam", "Something else"]) {
      expect(screen.getByRole("radio", { name: reason })).toBeTruthy();
    }
    await fireEvent.press(screen.getByRole("radio", { name: "I’m in it and want it removed" }));
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText("Thanks. The photo is hidden while we review it. You can also block Mia T.")).toBeTruthy();
    expect(sent()).toContainEqual(["POST", "/reports", { albumPhotoId: eventId(3003), reason: "includes_me" }]);
    expect(existingAlbum(EVENT)?.feed.getSnapshot().photos.map((shownPhoto) => shownPhoto.seq)).toEqual([2, 1]);
  });

  it("the report's done step offers to block who added it, and their photos leave the album", async () => {
    const MIA_TWO = photo(4, { uploader: MIA });
    albumApi([MIA_TWO, ...PHOTOS], chatState(), (path, options) => {
      if (path === "/reports" && options.method === "POST") return { reportId: "r1" };
      if (path === "/blocks" && options.method === "POST") return { blockId: "b1" };
      return undefined;
    });
    const shown = await openAlbum();
    await fireEvent(await screen.findByLabelText("Front left, added by Mia T."), "longPress");
    await fireEvent.press(screen.getByRole("button", { name: "Report photo" }));
    await shown.unmount();
    await render(wrap(<ReportRoute />));
    await fireEvent.press(screen.getByRole("radio", { name: "Spam or a scam" }));
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText("We’ll review it. You can also block Mia T.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Block Mia T." }));
    expect(screen.getByText("Block Mia T.?")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Block" }));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    expect(sent()).toContainEqual(["POST", "/blocks", { chatMemberId: MIA.chatMemberId }]);
    // Theirs go; yours stay.
    expect(existingAlbum(EVENT)?.feed.getSnapshot().photos.map((shownPhoto) => shownPhoto.seq)).toEqual([2]);
  });

  it("never offers to block the host, or for a report on the host's own photo", async () => {
    albumApi([photo(1, { uploader: { ...MIA, isHost: true } })], chatState(), (path, options) => (path === "/reports" && options.method === "POST" ? { reportId: "r1" } : undefined));
    const shown = await openAlbum();
    await fireEvent(await screen.findByLabelText("Photo 1 of 1, added by Mia T."), "longPress");
    await fireEvent.press(screen.getByRole("button", { name: "Report photo" }));
    await shown.unmount();
    await render(wrap(<ReportRoute />));
    await fireEvent.press(screen.getByRole("radio", { name: "Spam or a scam" }));
    await fireEvent.press(screen.getByRole("button", { name: "Send report" }));
    expect(await screen.findByText("We’ll review it.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Block Mia T." })).toBeNull();
  });

  it("a screen reader's action on your own tile deletes it, after asking", async () => {
    albumApi(PHOTOS, chatState(), (path, options) => (options.method === "DELETE" ? NO_CONTENT : undefined));
    await openAlbum();
    const mine = await screen.findByLabelText("Photo 2 of 3, added by you");
    expect(mine.props.accessibilityActions).toEqual([{ name: "delete", label: "Delete photo" }]);
    await fireEvent(mine, "accessibilityAction", { nativeEvent: { actionName: "delete" } });
    expect(screen.getByText("Delete this photo?")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByLabelText("Photo 2 of 3, added by you")).toBeNull());
    expect(sent()).toContainEqual(["DELETE", `${ALBUM}/${eventId(3002)}`, undefined]);
    expect(saidQueued()).toContain("Photo deleted.");
    expect(screen.getByText("Neon Static · 2 photos")).toBeTruthy();
  });

  it("a photo under review isn't deleted, and the sheet says why", async () => {
    albumApi(PHOTOS, chatState(), (_path, options) => {
      if (options.method === "DELETE") throw new ApiError(409, "It’s under review, so it can’t be deleted yet.", undefined, { code: "under_review" });
      return undefined;
    });
    await openAlbum();
    const mine = await screen.findByLabelText("Photo 2 of 3, added by you");
    await fireEvent(mine, "accessibilityAction", { nativeEvent: { actionName: "delete" } });
    expect(screen.getByText("It’s removed for everyone, unless it’s under review.")).toBeTruthy();
    queued.mockClear();
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("It’s under review, so it can’t be deleted yet.")).toBeTruthy();
    expect(screen.getByLabelText("Photo 2 of 3, added by you")).toBeTruthy();
    expect(saidQueued()).not.toContain("Photo deleted.");
  });

  it("the host's Hide that fails says so on the screen", async () => {
    albumApi(PHOTOS, chatState({}, { isHost: true }), (path, options) => {
      if (path.endsWith("/hide") && options.method === "POST") throw new ApiError(429, "Slow down.");
      return undefined;
    });
    await openAlbum();
    const theirs = await screen.findByLabelText("Front left, added by Mia T.");
    await fireEvent(theirs, "accessibilityAction", { nativeEvent: { actionName: "hide" } });
    expect(await screen.findByText("Couldn’t hide the photo. You’ve made a lot of changes. Try again later.")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("Couldn’t hide the photo. You’ve made a lot of changes. Try again later.");
  });

  it("a tile whose image didn't load asks for fresh links, and a tap tries again", async () => {
    albumApi();
    await openAlbum();
    const tile = await screen.findByTestId(`album-tile-${eventId(3003)}`);
    const reads = () => mockApi.calls.filter((call) => call.path.startsWith(ALBUM) && !call.options.method).length;
    const before = reads();
    await fireEvent(within(tile).getByTestId(`album-thumb-${eventId(3003)}`), "error", { nativeEvent: { error: "Expired." } });
    expect(screen.getByLabelText("Front left, added by Mia T.. Couldn’t load this photo. Tap to try again.")).toBeTruthy();
    await waitFor(() => expect(reads()).toBe(before + 1));
    await fireEvent.press(screen.getByLabelText("Front left, added by Mia T.. Couldn’t load this photo. Tap to try again."));
    expect(await screen.findByLabelText("Front left, added by Mia T.")).toBeTruthy();
  });

  it("someone in the chat sees Load more photos, and it reads the older ones", async () => {
    const older = [photo(0)];
    albumApi(PHOTOS, chatState(), (path, options) => {
      if (options.method) return undefined;
      if (path === `${ALBUM}?before=1`) return page(older, null);
      if (path === ALBUM) return { ...page(PHOTOS, summary({ photoCount: 4 })), hasMore: true };
      return undefined;
    });
    await openAlbum();
    const more = await screen.findByRole("button", { name: "Load more photos" });
    await fireEvent.press(more);
    expect(await screen.findByLabelText("Photo 4 of 4, added by Mia T.")).toBeTruthy();
    expect(screen.getByText("That’s every photo.")).toBeTruthy();
  });

  it("a host who hasn't joined the chat is sent to join it, and once adding has closed it's to see them", async () => {
    jest.setSystemTime(Date.parse("2026-11-18T00:00:00.000Z"));
    albumApi(PHOTOS, chatState({}, { member: false, isHost: true, canJoin: true, chatMemberId: undefined }));
    await openAlbum();
    await fireEvent.press(await screen.findByRole("button", { name: "Join to see photos" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/chat/[eventId]", params: { eventId: EVENT, slug: "event-1" } });
    expect(mockApi.calls.some((call) => call.path.startsWith(ALBUM))).toBe(false);
  });

  it("others' photos offer a member Report", async () => {
    albumApi();
    await openAlbum();
    expect((await screen.findByLabelText("Front left, added by Mia T.")).props.accessibilityActions).toEqual([{ name: "report", label: "Report photo" }]);
  });
});

describe("adding photos", () => {
  it("picks, reviews with captions, then adds them, the tray saying how it's going and the new ones leading the grid", async () => {
    albumApi();
    mockPick.mockResolvedValue({
      photos: [
        { uri: "file:///picked/a.heic", width: 4032, height: 3024, caption: "" },
        { uri: "file:///picked/b.jpg", width: 1200, height: 800, caption: "" },
      ],
      more: false,
    });
    await openAlbum();
    await fireEvent.press(await screen.findByRole("button", { name: "Add photos" }));
    expect(mockPick).toHaveBeenCalledWith(10);
    expect(await screen.findByRole("header", { name: "Add 2 photos" })).toBeTruthy();
    expect(screen.getByText("People at this event can see and save these. Only add photos you took.")).toBeTruthy();
    const firstCaption = screen.getByLabelText("Caption (optional) for photo 1 of 2");
    expect(screen.getByLabelText("Caption (optional) for photo 2 of 2")).toBeTruthy();
    await fireEvent.changeText(firstCaption, "Front left");
    await fireEvent.press(screen.getByRole("button", { name: "Add 2 photos" }));
    expect(await screen.findByText("2 photos added")).toBeTruthy();
    expect(saidQueued()).toEqual(expect.arrayContaining(["Adding 2 photos.", "2 photos added."]));
    expect((mockSteps as ReturnType<typeof quickSteps>).added).toEqual([{ uploadId: eventId(7001), caption: "Front left" }, { uploadId: eventId(7002) }]);
    expect(screen.getByText("Neon Static · 5 photos")).toBeTruthy();
    expect(screen.getByLabelText("Front left, added by you")).toBeTruthy();
    const bar = screen.getByRole("progressbar");
    expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 2, now: 2, text: "2 of 2" });
  });

  it("removing the last photo in review closes it, and nothing is added", async () => {
    albumApi();
    mockPick.mockResolvedValue({ photos: [{ uri: "file:///picked/a.jpg", width: 100, height: 100, caption: "" }], more: true });
    await openAlbum();
    await fireEvent.press(await screen.findByRole("button", { name: "Add photos" }));
    expect(await screen.findByText("Only the first 10 are added. Add the rest after these.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByRole("header", { name: "Add 1 photo" })).toBeNull();
    expect(screen.queryByTestId("upload-tray")).toBeNull();
  });

  it("with no room left, says why instead of opening the picker", async () => {
    albumApi(PHOTOS, chatState({ album: summary({ uploadsLeft: 0, yourPhotoCount: 30 }) }));
    await openAlbum();
    await fireEvent.press(await screen.findByRole("button", { name: "Add photos" }));
    expect(screen.getByText("You’ve added 30 photos, the most for one event.")).toBeTruthy();
    expect(announce).toHaveBeenCalledWith("You’ve added 30 photos, the most for one event.");
    expect(mockPick).not.toHaveBeenCalled();
  });

  it("a failed photo says why under Details, and can be tried again on its own", async () => {
    let fail = true;
    mockSteps = quickSteps({
      put: async () => {
        if (fail) throw new ApiError(0, "Offline.");
      },
    });
    albumApi();
    mockPick.mockResolvedValue({ photos: [{ uri: "file:///picked/a.jpg", width: 100, height: 100, caption: "" }], more: false });
    await openAlbum();
    await fireEvent.press(await screen.findByRole("button", { name: "Add photos" }));
    await fireEvent.press(await screen.findByRole("button", { name: "Add 1 photo" }));
    expect(await screen.findByText("1 couldn’t be added.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByLabelText("Photo 1: Couldn’t upload. Check your connection.")).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByRole("button", { name: "Try photo 1 again" }));
    expect(await screen.findByText("1 photo added")).toBeTruthy();
  });

  it("uploads closed: no Add photos, and the notice says when they closed", async () => {
    jest.setSystemTime(Date.parse("2026-11-18T00:00:00.000Z"));
    // The server says so too (canUpload), as it would after the close.
    albumApi(PHOTOS, chatState({ album: summary({ canUpload: false }) }));
    await openAlbum();
    expect(await screen.findByText("Adding photos closed on Wed 18 Nov. Photos are deleted on 13 Feb.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add photos" })).toBeNull();
  });
});

describe("the viewer", () => {
  it("shows the counter, the caption and who added it, and pages with Previous and Next", async () => {
    albumApi();
    await openViewer(eventId(3003));
    expect(await screen.findByLabelText("1 of 3")).toBeTruthy();
    expect(screen.getByText("Front left")).toBeTruthy();
    expect(screen.getByText("Added by Mia T. · Sat 14 Nov, 7:05 pm")).toBeTruthy();
    // At the start: Previous stays focusable and says so, on screen too.
    expect(screen.getByRole("button", { name: "First photo" })).toBeTruthy();
    expect(screen.getByText("First photo")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("2 of 3")).toBeTruthy();
    expect(saidQueued()).toContain("2 of 3");
    expect(screen.getByText("Added by you · Sat 14 Nov, 7:05 pm")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("button", { name: "Last photo" })).toBeTruthy();
  });

  it("counts the whole album, and Next at the end of what's loaded reads the older photos", async () => {
    albumApi(PHOTOS, chatState(), (path, options) => {
      if (options.method) return undefined;
      if (path === `${ALBUM}?before=1`) return page([photo(0)], null);
      if (path === ALBUM) return { ...page(PHOTOS, summary({ photoCount: 4 })), hasMore: true };
      return undefined;
    });
    await openViewer(eventId(3001));
    expect(await screen.findByLabelText("3 of 4")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(screen.getByLabelText("4 of 4")).toBeTruthy());
    expect(screen.getByRole("button", { name: "Last photo" })).toBeTruthy();
    expect(screen.getByText("Last photo")).toBeTruthy();
  });

  it("marks the host's photos, and names the photo as an image", async () => {
    albumApi([photo(1, { uploader: { ...MIA, isHost: true } })]);
    await openViewer(eventId(3001));
    expect(await screen.findByLabelText("From the host. Added by Mia T. · Sat 14 Nov, 7:05 pm")).toBeTruthy();
    expect(screen.getByText("Host")).toBeTruthy();
    expect(screen.getByRole("image", { name: "Photo 1 of 1" })).toBeTruthy();
  });

  it("shares the photo's file", async () => {
    albumApi();
    mockShare.mockResolvedValue(undefined);
    await openViewer(eventId(3001));
    await fireEvent.press(await screen.findByRole("button", { name: "Share" }));
    expect(mockShare).toHaveBeenCalledWith(mockApi, EVENT, eventId(3001));
  });

  it("says when sharing failed", async () => {
    albumApi();
    mockShare.mockRejectedValue(new Error("nope"));
    await openViewer(eventId(3001));
    await fireEvent.press(await screen.findByRole("button", { name: "Share" }));
    expect(await screen.findByText("Couldn’t share it. Try again.")).toBeTruthy();
  });

  it("the host sees a hidden photo with the notice, and Unhide shows it again", async () => {
    albumApi([photo(2, { hidden: true }), photo(1)], chatState({}, { isHost: true }), (path, options) => (path.endsWith("/unhide") && options.method === "POST" ? NO_CONTENT : undefined));
    await openViewer(eventId(3002));
    expect(await screen.findByText("Hidden from members.")).toBeTruthy();
    await fireEvent.press(screen.getByRole("button", { name: "Unhide" }));
    await waitFor(() => expect(screen.queryByText("Hidden from members.")).toBeNull());
    expect(sent()).toContainEqual(["POST", `${ALBUM}/${eventId(3002)}/unhide`, {}]);
    expect(saidQueued()).toContain("Photo shown again.");
  });

  it("deleting your own photo moves on to the next", async () => {
    albumApi(PHOTOS, chatState(), (_path, options) => (options.method === "DELETE" ? NO_CONTENT : undefined));
    await openViewer(eventId(3002));
    await fireEvent.press(await screen.findByRole("button", { name: "Photo options" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delete photo" }));
    await fireEvent.press(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.getByLabelText("2 of 2")).toBeTruthy());
    expect(screen.getByText("Added by Mia T. · Sat 14 Nov, 7:05 pm")).toBeTruthy();
  });

  it("a photo that went while it was open says so in its place", async () => {
    albumApi();
    await openViewer(eventId(3002));
    expect(await screen.findByLabelText("2 of 3")).toBeTruthy();
    await act(async () => existingAlbum(EVENT)?.feed.removeWhere((gone) => gone.photoId === eventId(3002)));
    expect(await screen.findByText("This photo isn’t available any more.")).toBeTruthy();
    expect(screen.getByLabelText("2 of 2")).toBeTruthy();
  });
});

describe("the ways in", () => {
  it("the chat's header has Photos when there's an album for this account", async () => {
    albumApi();
    mockParams = { eventId: EVENT, slug: "event-1" };
    await render(wrap(<ChatRoute />));
    await fireEvent.press(await screen.findByRole("button", { name: "Photos" }));
    expect(mockPush).toHaveBeenCalledWith({ pathname: "/album/[eventId]", params: { eventId: EVENT, slug: "event-1" } });
  });

  it("the host's Chat settings have Photos on", async () => {
    albumApi(PHOTOS, chatState({}, { isHost: true }));
    mockParams = { eventId: EVENT, slug: "event-1" };
    await render(wrap(<ChatRoute />));
    await fireEvent.press(await screen.findByRole("button", { name: "Chat options" }));
    expect(screen.getByRole("switch", { name: "Photos on" })).toBeTruthy();
  });

  it("the community card has a Photos row under the chat's", async () => {
    const onOpenPhotos = jest.fn();
    await render(wrap(<CommunityCard chat={chatState({ album: summary({ photoCount: 48 }) })} zone="Australia/Melbourne" onOpenChat={() => undefined} onOpenPhotos={onOpenPhotos} />));
    const card = screen.getByTestId("community-card");
    await fireEvent.press(within(card).getByRole("link", { name: "Photos, 48 photos" }));
    expect(onOpenPhotos).toHaveBeenCalled();
    process.env.EXPO_PUBLIC_EVENT_ALBUM = "0";
    await render(wrap(<CommunityCard chat={chatState()} zone="Australia/Melbourne" onOpenChat={() => undefined} onOpenPhotos={onOpenPhotos} />));
    expect(screen.queryByRole("link", { name: /^Photos/ })).toBeNull();
  });
});
