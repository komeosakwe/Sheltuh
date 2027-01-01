import { AppState, type AppStateStatus } from "react-native";
import { ApiError, SignedOutError } from "~/api/client";
import { NotFoundError } from "~/api/events";
import { albumFailure, PutFailedError } from "~/fan/album/album-errors";
import { AppAlbum } from "~/fan/album/album-feed";
import {
  addedLine,
  albumVisible,
  canAddPhotos,
  captionLabel,
  DELETE_BODY,
  entryPhotosLine,
  noRoomText,
  noticeLine,
  pickLimit,
  tileLabel,
} from "~/fan/album/album-words";
import { stopWatchingPhone } from "~/fan/album/phone-state";
import { forgetUploadQueues, uploadQueueFor, type AppUploadQueue, type PhoneSteps, type PickedPhoto } from "~/fan/album/upload-queue";
import { fitInside, preparePhoto, putPhoto } from "~/fan/album/upload-steps";
import { albumFailureText, type EventAlbumPage, type EventAlbumSummary, type EventAlbumUpload, type EventChatState, type EventPhoto } from "~/shared";
import { eventId, fakeApi } from "./fan-fixtures";

const mockRender = jest.fn();
const mockResize = jest.fn();
const mockSave = jest.fn();
jest.mock("expo-image-manipulator", () => ({
  SaveFormat: { JPEG: "jpeg" },
  ImageManipulator: {
    manipulate: (source: unknown, options?: unknown) => {
      mockRender(source, options);
      const context = {
        resize: (size: unknown) => {
          mockResize(size);
          return context;
        },
        renderAsync: async () => ({ width: typeof source === "string" ? 2048 : 2048, height: 1536, saveAsync: mockSave }),
      };
      return context;
    },
  },
}));
const mockUpload = jest.fn();
jest.mock("expo-file-system", () => ({
  UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 },
  Paths: { cache: "file:///cache" },
  Directory: class {
    get exists() {
      return false;
    }
    create() {}
    delete() {}
  },
  File: class {
    mockUri: string;
    constructor(mockPath: string) {
      this.mockUri = mockPath;
    }
    get size() {
      return 123_456;
    }
    upload(...args: unknown[]) {
      return mockUpload(this.mockUri, ...args);
    }
    delete() {}
  },
}));
// The phone's steps for the queue (a stand-in per test); preparePhoto and putPhoto themselves are tested below.
let mockPhoneSteps: PhoneSteps;
jest.mock("~/fan/album/upload-steps", () => ({
  ...jest.requireActual<typeof import("~/fan/album/upload-steps")>("~/fan/album/upload-steps"),
  phoneUploadSteps: () => mockPhoneSteps,
}));
// NetInfo, as the album's uploads hear it.
let mockNet: { onChange: (online: boolean) => void; onBack?: () => void } | null = null;
jest.mock("~/door/useOnline", () => ({
  useOnline: () => true,
  watchOnline: (onChange: (online: boolean) => void, onBack?: () => void) => {
    mockNet = { onChange, ...(onBack ? { onBack } : {}) };
    return () => {
      mockNet = null;
    };
  },
}));

const EVENT = eventId(1);
const NOW = new Date("2026-11-14T09:00:00.000Z");

function summary(overrides: Partial<EventAlbumSummary> = {}): EventAlbumSummary {
  return {
    enabled: true,
    locked: false,
    uploadsOpenAt: "2026-11-14T07:00:00.000Z",
    uploadsCloseAt: "2026-11-17T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    photoCount: 48,
    yourPhotoCount: 2,
    uploadsLeft: 28,
    canUpload: true,
    ...overrides,
  };
}

function photo(seq: number, overrides: Partial<EventPhoto> = {}): EventPhoto {
  return {
    photoId: eventId(3000 + seq),
    seq,
    width: 2048,
    height: 1536,
    addedAt: "2026-11-14T12:02:00.000Z",
    uploader: { chatMemberId: eventId(500), displayName: "Mia T.", isHost: false },
    fromYou: false,
    thumbUrl: `https://r2.example/t${seq}`,
    fullUrl: `https://r2.example/f${seq}`,
    downloadUrl: `/events/${EVENT}/album/${eventId(3000 + seq)}/download`,
    ...overrides,
  };
}

function chat(overrides: Partial<EventChatState> = {}, me: Partial<EventChatState["me"]> = {}): EventChatState {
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
    me: { member: true, isHost: false, canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0, ...me },
  };
}

const flags = { chat: process.env.EXPO_PUBLIC_EVENT_CHAT, album: process.env.EXPO_PUBLIC_EVENT_ALBUM };
beforeEach(() => {
  process.env.EXPO_PUBLIC_EVENT_CHAT = "1";
  process.env.EXPO_PUBLIC_EVENT_ALBUM = "1";
});
afterEach(() => {
  for (const [name, value] of [
    ["EXPO_PUBLIC_EVENT_CHAT", flags.chat],
    ["EXPO_PUBLIC_EVENT_ALBUM", flags.album],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("the album's words", () => {
  it("labels a tile by its caption, else its place, then who added it", () => {
    expect(tileLabel(photo(1, { caption: "Front left" }), 1, 48)).toBe("Front left, added by Mia T.");
    expect(tileLabel(photo(2), 3, 48)).toBe("Photo 3 of 48, added by Mia T.");
    expect(tileLabel(photo(3, { fromYou: true }), 4, 48)).toBe("Photo 4 of 48, added by you");
    expect(tileLabel(photo(4, { hidden: true }), 5, 48)).toBe("Photo 5 of 48, added by Mia T., hidden from members");
  });

  it("says who added a photo and when, in the event's zone", () => {
    expect(addedLine(photo(1), NOW, "Australia/Melbourne")).toBe("Added by Mia T. · Sat 14 Nov, 11:02 pm");
    expect(addedLine(photo(1, { fromYou: true }), NOW, "Australia/Melbourne")).toBe("Added by you · Sat 14 Nov, 11:02 pm");
  });

  it("says when photos are deleted, and when adding them closed", () => {
    expect(noticeLine(summary(), NOW, "Australia/Melbourne")).toBe("For people at this event. Ask before you post someone. Photos are deleted on 13 Feb.");
    expect(noticeLine(summary(), new Date("2026-11-18T00:00:00.000Z"), "Australia/Melbourne")).toBe(
      "Adding photos closed on Wed 18 Nov. Photos are deleted on 13 Feb.",
    );
  });

  it("offers at most 10 at once, and says why none can be added", () => {
    expect(pickLimit(summary())).toBe(10);
    expect(pickLimit(summary({ uploadsLeft: 3 }))).toBe(3);
    expect(pickLimit(summary({ uploadsLeft: 0 }))).toBe(0);
    expect(noRoomText(summary({ uploadsLeft: 0, yourPhotoCount: 30 }), NOW)).toBe("You’ve added 30 photos, the most for one event.");
    expect(noRoomText(summary({ uploadsLeft: 0, photoCount: 1000 }), NOW)).toBe("This album is full.");
    expect(noRoomText(summary({ uploadsLeft: 0 }), new Date("2026-11-18T00:00:00.000Z"))).toBe("Adding photos has closed.");
  });

  it("shows Add photos as the server says (canUpload), and while open with no room left, so a tap says why", () => {
    expect(canAddPhotos(summary(), NOW)).toBe(true);
    // No ticket, a suspended profile: the server says no, whatever the clock.
    expect(canAddPhotos(summary({ canUpload: false }), NOW)).toBe(false);
    expect(canAddPhotos(summary({ canUpload: false, uploadsLeft: 0, yourPhotoCount: 30 }), NOW)).toBe(true);
    expect(canAddPhotos(summary({ canUpload: false, uploadsLeft: 0 }), new Date("2026-11-18T00:00:00.000Z"))).toBe(false);
    expect(canAddPhotos(summary({ canUpload: false, uploadsLeft: 0, locked: true }), NOW)).toBe(false);
  });

  it("names each caption by its photo, and doesn't promise a delete that a review stops", () => {
    expect(captionLabel(2, 7)).toBe("Caption (optional) for photo 2 of 7");
    expect(DELETE_BODY).toBe("It’s removed for everyone, unless it’s under review.");
  });

  it("shows the album's way in only to people in the chat (the host too), with the build's switch on", () => {
    expect(albumVisible(chat())).toBe(true);
    expect(albumVisible(chat({ album: undefined }))).toBe(false);
    expect(albumVisible(chat({ album: summary({ photoCount: null }) }))).toBe(false);
    expect(albumVisible(chat({}, { member: false, canJoin: true }))).toBe(false);
    expect(albumVisible(chat({ album: summary({ enabled: false }) }))).toBe(false);
    expect(albumVisible(chat({ album: summary({ enabled: false }) }, { isHost: true }))).toBe(true);
    // A host who hasn't joined the chat is sent to join it from the album, as on the web.
    expect(albumVisible(chat({}, { member: false, isHost: true }))).toBe(false);
    process.env.EXPO_PUBLIC_EVENT_ALBUM = "0";
    expect(albumVisible(chat())).toBe(false);
  });

  it("words the entry row", () => {
    expect(entryPhotosLine(chat(), "Australia/Melbourne", NOW)).toBe("48 photos");
    expect(entryPhotosLine(chat({ album: summary({ photoCount: 1 }) }), "Australia/Melbourne", NOW)).toBe("1 photo");
    expect(entryPhotosLine(chat({ album: summary({ photoCount: 0 }) }), "Australia/Melbourne", NOW)).toBe("Add the first photos");
    expect(entryPhotosLine(chat({ phase: "read_only" }), "Australia/Melbourne", NOW)).toBe("48 photos · save them by 13 Feb");
  });
});

describe("the app's errors, as the shared classifier reads them", () => {
  const refused = (status: number, code?: string) => new ApiError(status, "No.", undefined, code ? { code } : undefined);
  const online = () => true;
  const offline = () => false;

  it("reads a photo not there any more as gone, and a photo under review as not deletable yet", () => {
    expect(albumFailure(new NotFoundError(), "delete", online)).toMatchObject({ kind: "gone", words: "photoGone", final: true });
    const review = albumFailure(refused(409, "under_review"), "delete", online);
    expect(review).toMatchObject({ kind: "under_review", final: true });
    expect(albumFailureText(review)).toBe("It’s under review, so it can’t be deleted yet.");
  });

  it("tells offline from no answer by what the phone says, and a signed-out session from both", () => {
    expect(albumFailure(refused(0), "read", offline)).toMatchObject({ kind: "offline" });
    expect(albumFailure(refused(0), "read", online)).toMatchObject({ kind: "unreachable" });
    expect(albumFailure(new PutFailedError(0), "upload", offline)).toMatchObject({ kind: "offline", stopBatch: true });
    expect(albumFailure(new PutFailedError(0), "upload", online)).toMatchObject({ kind: "unreachable" });
    expect(albumFailure(new SignedOutError(), "upload", online)).toMatchObject({ kind: "session", stopBatch: true });
  });

  it("reads storage's refusal, the caps and the album's own 404 and 403 as the upload tray needs them", () => {
    expect(albumFailure(new PutFailedError(403), "upload", online)).toMatchObject({ kind: "put_refused" });
    expect(albumFailure(new NotFoundError(), "upload", online)).toMatchObject({ kind: "gone", final: true, stopBatch: true });
    expect(albumFailure(refused(403, "no_ticket"), "upload", online)).toMatchObject({ kind: "no_ticket", final: true, stopBatch: true });
    expect(albumFailure(refused(409, "member_full"), "upload", online)).toMatchObject({ kind: "member_full", final: true, stopBatch: true });
    expect(albumFailure(refused(429), "upload", online)).toMatchObject({ kind: "rate_limited", words: "daily", final: true });
    // A server with no album route: photos aren't available.
    expect(albumFailure(new ApiError(404, "Not found", undefined, undefined, null, true), "read", online)).toMatchObject({ status: 503, kind: "unavailable" });
  });
});

const page = (items: EventPhoto[], more: Partial<EventAlbumPage> = {}): EventAlbumPage => ({
  items,
  hasMore: false,
  removedSince: [],
  serverTime: "2026-11-14T09:00:00.000Z",
  ...more,
});
const flush = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};

describe("the album (the shared feed over the app's client)", () => {
  const ALBUM = `/events/${EVENT}/album`;

  it("opens the newest page, and says why there's nothing to show", async () => {
    const album = new AppAlbum(EVENT, fakeApi(() => page([photo(2), photo(1)], { album: summary({ photoCount: 2 }) })), { isHost: false });
    await album.open();
    expect(album.getSnapshot().load).toEqual({ status: "ready" });
    expect(album.getSnapshot().snap.photos.map((shown) => shown.seq)).toEqual([2, 1]);

    const statusOf = async (error: unknown) => {
      const failing = new AppAlbum(
        EVENT,
        fakeApi(() => {
          throw error;
        }),
        { isHost: false },
      );
      await failing.open();
      return failing.getSnapshot().load;
    };
    expect(await statusOf(new NotFoundError())).toEqual({ status: "gone", reason: "unavailable" });
    expect(await statusOf(new ApiError(409, "Off.", undefined, { code: "album_off" }))).toEqual({ status: "gone", reason: "off" });
    expect(await statusOf(new ApiError(503, "Off.", undefined, { code: "event_album_off" }))).toEqual({ status: "gone", reason: "paused" });
    expect(await statusOf(new ApiError(429, "Busy."))).toEqual({ status: "error", message: "Lots of people are here right now. Try again in a minute." });
    expect(await statusOf(new SignedOutError())).toEqual({ status: "error", message: "Your session has expired. Sign in again, then try again." });
  });

  it("polls with since on every page, follows more than 60 new photos, and drops removals from every page", async () => {
    const api = fakeApi((path) => {
      const query = new URLSearchParams(path.split("?")[1] ?? "");
      if (!query.has("after")) return page([photo(3), photo(2), photo(1)], { nextAfter: 3, album: summary({ photoCount: 3 }) });
      if (query.get("after") === "3") return page([photo(4)], { hasMore: true, nextAfter: 4, removedSince: [photo(1).photoId], serverTime: "2026-11-14T09:01:00.000Z" });
      return page([photo(5)], { nextAfter: 5, removedSince: [photo(2).photoId], serverTime: "2026-11-14T09:01:00.000Z" });
    });
    const album = new AppAlbum(EVENT, api, { isHost: false });
    await album.open();
    await album.feed.poll();
    const polls = api.calls.map((call) => call.path).filter((path) => path.includes("after="));
    expect(polls).toEqual([
      `${ALBUM}?after=3&since=${encodeURIComponent("2026-11-14T09:00:00.000Z")}`,
      `${ALBUM}?after=4&since=${encodeURIComponent("2026-11-14T09:00:00.000Z")}`,
    ]);
    expect(album.getSnapshot().snap.photos.map((shown) => shown.seq)).toEqual([5, 4, 3]);
  });

  it("asks for fresh links when an image doesn't load", async () => {
    jest.useFakeTimers({ now: NOW, doNotFake: ["setTimeout", "clearTimeout", "setImmediate", "nextTick", "queueMicrotask"] });
    try {
      let version = 0;
      const api = fakeApi(() => page([photo(2, { thumbUrl: `https://r2.example/t2?v=${version}` }), photo(1)], { album: summary({ photoCount: 2 }) }));
      const album = new AppAlbum(EVENT, api, { isHost: false });
      await album.open();
      version = 1;
      album.feed.linkFailed(photo(2).photoId, { fromUser: true });
      await flush();
      expect(api.calls.map((call) => call.path).at(-1)).toBe(`${ALBUM}?before=3`);
      expect(album.getSnapshot().snap.photos[0]?.thumbUrl).toBe("https://r2.example/t2?v=1");
    } finally {
      jest.useRealTimers();
    }
  });

  it("raises what's left to add after a delete, and marks and drops photos the host and reports hide", async () => {
    const album = new AppAlbum(EVENT, fakeApi(() => page([photo(2), photo(1, { fromYou: true })], { album: summary({ photoCount: 2, yourPhotoCount: 1, uploadsLeft: 28 }) })), { isHost: true });
    await album.open();
    album.feed.added(photo(3, { fromYou: true }));
    expect(album.getSnapshot().snap.summary).toMatchObject({ photoCount: 3, yourPhotoCount: 2, uploadsLeft: 27 });
    album.feed.deleted(photo(1).photoId);
    expect(album.getSnapshot().snap.summary).toMatchObject({ photoCount: 2, yourPhotoCount: 1, uploadsLeft: 28 });
    album.feed.hidHere(photo(2).photoId);
    expect(album.getSnapshot().snap.photos.find((shown) => shown.seq === 2)?.hidden).toBe(true);
    album.feed.unhidHere(photo(2).photoId);
    expect(album.getSnapshot().snap.photos.find((shown) => shown.seq === 2)?.hidden).toBeUndefined();
  });
});

describe("the upload queue (the shared queue over the phone's steps)", () => {
  const ACCOUNT = "account-1";
  const picked = (n: number): PickedPhoto => ({ uri: `file:///cache/ImagePicker/${n}.heic`, width: 4032, height: 3024, caption: n === 1 ? " Front left " : "" });
  const address = (n: number, expiresAt = new Date(Date.now() + 900_000).toISOString()): EventAlbumUpload => ({
    uploadId: eventId(7000 + n),
    url: `https://r2.example/staged/${n}`,
    headers: { "content-type": "image/jpeg", "content-length": "1000" },
    expiresAt,
    maxBytes: 8_388_608,
  });

  function phoneSteps(overrides: Partial<PhoneSteps> = {}) {
    let made = 0;
    const calls = { create: 0, put: [] as string[], add: [] as unknown[], discard: [] as string[] };
    const base: PhoneSteps = {
      prepare: async (photo) => ({ uri: photo.uri.replace("/ImagePicker/", "/ImageManipulator/").replace(".heic", ".jpg"), size: 1000 }),
      create: async () => {
        calls.create += 1;
        return address(++made);
      },
      put: async (upload, _uri, onProgress) => {
        calls.put.push(upload.uploadId);
        onProgress(500);
        onProgress(1000);
      },
      add: async (input) => {
        calls.add.push(input);
        return photo(100 + calls.add.length, { photoId: input.uploadId, fromYou: true });
      },
      discard: (uri) => calls.discard.push(uri),
      ...overrides,
    };
    mockPhoneSteps = base;
    return calls;
  }
  const api = fakeApi(() => undefined);
  const start = (queue: AppUploadQueue, photos: PickedPhoto[]) => queue.start(photos.map((p) => ({ file: { ...p }, caption: p.caption, preview: p.uri })));

  let appState: ((next: AppStateStatus) => void) | null = null;
  beforeEach(() => {
    jest.spyOn(AppState, "addEventListener").mockImplementation((type, listener) => {
      if (type === "change") appState = listener as (next: AppStateStatus) => void;
      return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
    });
  });
  afterEach(() => {
    forgetUploadQueues();
    stopWatchingPhone();
    appState = null;
    jest.restoreAllMocks();
  });

  it("adds each photo in three steps, two at a time, with its caption, and deletes the copies it made", async () => {
    const calls = phoneSteps();
    const added: EventPhoto[] = [];
    const queue = uploadQueueFor(api, ACCOUNT, EVENT, (shown) => added.push(shown));
    start(queue, [picked(1), picked(2), picked(3)]);
    expect(queue.getSnapshot().items.filter((item) => item.status !== "waiting")).toHaveLength(2);
    await flush();
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual(["done", "done", "done"]);
    expect(added).toHaveLength(3);
    expect(calls.add[0]).toEqual({ uploadId: eventId(7001), caption: "Front left" });
    expect(calls.add[1]).toEqual({ uploadId: eventId(7002) });
    // The shrunk copies go once added; the picker's copies (the tray's pictures) when the tray is cleared.
    expect(calls.discard).toEqual(["file:///cache/ImageManipulator/1.jpg", "file:///cache/ImageManipulator/2.jpg", "file:///cache/ImageManipulator/3.jpg"]);
    queue.clear();
    expect(calls.discard.slice(3)).toEqual([picked(1).uri, picked(2).uri, picked(3).uri]);
  });

  it("keeps one queue per account and event", () => {
    phoneSteps();
    const mine = uploadQueueFor(api, ACCOUNT, EVENT, () => undefined);
    expect(uploadQueueFor(api, ACCOUNT, EVENT, () => undefined)).toBe(mine);
    expect(uploadQueueFor(api, "account-2", EVENT, () => undefined)).not.toBe(mine);
  });

  it("fails for good a file it can't read or that's too large, and stops the batch on the album's own 404", async () => {
    phoneSteps({
      prepare: async (photo) => {
        if (photo.uri.includes("/1.")) throw new Error("Can't decode.");
        return { uri: "file:///cache/ImageManipulator/x.jpg", size: photo.uri.includes("/2.") ? 9_000_000 : 1000 };
      },
      create: async () => {
        throw new NotFoundError();
      },
    });
    const queue = uploadQueueFor(api, ACCOUNT, EVENT, () => undefined);
    start(queue, [picked(1), picked(2), picked(3), picked(4)]);
    await flush();
    const failures = queue.getSnapshot().items.map((item) => item.failure && [item.failure.kind, item.failure.final]);
    expect(failures).toEqual([
      ["not_photo", true],
      ["too_large", true],
      ["gone", true],
      // Waiting behind the 404: stopped with it.
      ["gone", true],
    ]);
  });

  it("trusts a new upload address whatever the phone's clock says", async () => {
    const calls = phoneSteps({ create: async () => address(1, "2020-01-01T00:00:00.000Z") });
    const queue = uploadQueueFor(api, ACCOUNT, EVENT, () => undefined);
    start(queue, [picked(2)]);
    await flush();
    expect(queue.getSnapshot().items[0]?.status).toBe("done");
    expect(calls.put).toEqual([eventId(7001)]);
  });

  it("in the background stops the PUT, and sends it again to the same address once back in front", async () => {
    const stopped: string[] = [];
    const held: { finish?: () => void } = {};
    const calls = phoneSteps({
      put: (upload, _uri, _progress, signal) =>
        new Promise<void>((resolve, reject) => {
          calls.put.push(upload.uploadId);
          held.finish = resolve;
          signal.addEventListener("abort", () => {
            stopped.push(upload.uploadId);
            reject(Object.assign(new Error("Aborted."), { name: "AbortError" }));
          });
        }),
    });
    const queue = uploadQueueFor(api, ACCOUNT, EVENT, () => undefined);
    start(queue, [picked(2)]);
    await flush();
    expect(calls.put).toEqual([eventId(7001)]);
    appState?.("background");
    await flush();
    expect(stopped).toEqual([eventId(7001)]);
    // Not failed: waiting to carry on.
    expect(queue.getSnapshot().items[0]?.status).toBe("uploading");
    appState?.("active");
    await flush();
    expect(calls.put).toEqual([eventId(7001), eventId(7001)]);
    expect(calls.create).toBe(1);
    held.finish?.();
    await flush();
    expect(queue.getSnapshot().items[0]?.status).toBe("done");
  });

  it("tries again by itself what failed for the connection, once the phone is back online", async () => {
    let down = true;
    phoneSteps({
      put: async () => {
        if (down) throw new PutFailedError(0);
      },
    });
    const queue = uploadQueueFor(api, ACCOUNT, EVENT, () => undefined);
    start(queue, [picked(2)]);
    await flush();
    expect(queue.getSnapshot().items[0]?.failure?.kind).toBe("unreachable");
    down = false;
    mockNet?.onBack?.();
    await flush();
    expect(queue.getSnapshot().items[0]?.status).toBe("done");
  });

  it("deletes a photo shrunk after it was cancelled, and on sign-out stops everything and deletes what it made", async () => {
    const held: { shrunk?: () => void } = {};
    const calls = phoneSteps({
      prepare: (photo) =>
        new Promise((resolve) => {
          held.shrunk = () => resolve({ uri: photo.uri.replace("/ImagePicker/", "/ImageManipulator/"), size: 1000 });
        }),
    });
    const queue = uploadQueueFor(api, ACCOUNT, EVENT, () => undefined);
    start(queue, [picked(2)]);
    await flush();
    expect(queue.cancel()).toEqual({ cancelled: 1, finishing: 0 });
    held.shrunk?.();
    await flush();
    expect(calls.discard).toEqual([picked(2).uri, "file:///cache/ImageManipulator/2.heic"]);

    start(queue, [picked(3)]);
    await flush();
    forgetUploadQueues();
    held.shrunk?.();
    await flush();
    expect(calls.discard.slice(2)).toEqual([picked(3).uri, "file:///cache/ImageManipulator/3.heic"]);
    expect(calls.create).toBe(0);
  });
});

describe("the phone's steps", () => {
  it("shrinks a photo to 2048 on its longer side and writes it again as a JPEG at 0.82", async () => {
    expect(fitInside(4032, 3024)).toEqual({ width: 2048 });
    expect(fitInside(3024, 4032)).toEqual({ height: 2048 });
    expect(fitInside(2048, 1536)).toBeNull();
    mockSave.mockResolvedValue({ uri: "file:///cache/ImageManipulator/a.jpg", width: 2048, height: 1536 });
    const made = await preparePhoto({ uri: "file:///picked/a.heic", width: 4032, height: 3024, caption: "" });
    expect(mockRender).toHaveBeenCalledWith("file:///picked/a.heic", { maxWidth: 2048, maxHeight: 2048 });
    expect(mockResize).not.toHaveBeenCalled();
    expect(mockSave).toHaveBeenCalledWith({ format: "jpeg", compress: 0.82 });
    expect(made).toEqual({ uri: "file:///cache/ImageManipulator/a.jpg", size: 123_456 });
  });

  it("PUTs the file with exactly the signed headers, and reads storage's refusal and no answer as PutFailedError", async () => {
    const signal = new AbortController().signal;
    const progress = jest.fn();
    mockUpload.mockImplementation(async (_uri: string, _url: string, options: { onProgress: (p: { bytesSent: number }) => void }) => {
      options.onProgress({ bytesSent: 10 });
      return { status: 200, body: "", headers: {} };
    });
    await putPhoto("https://r2.example/put", { "content-type": "image/jpeg", "content-length": "5" }, "file:///cache/a.jpg", progress, signal);
    expect(mockUpload).toHaveBeenCalledWith(
      "file:///cache/a.jpg",
      "https://r2.example/put",
      expect.objectContaining({ httpMethod: "PUT", uploadType: 0, headers: { "content-type": "image/jpeg", "content-length": "5" }, sessionType: "foreground", signal }),
    );
    expect(progress).toHaveBeenCalledWith(10);
    mockUpload.mockResolvedValueOnce({ status: 403, body: "", headers: {} });
    await expect(putPhoto("https://r2.example/put", {}, "file:///cache/a.jpg", progress, signal)).rejects.toEqual(new PutFailedError(403));
    mockUpload.mockRejectedValueOnce(new Error("The network connection was lost."));
    await expect(putPhoto("https://r2.example/put", {}, "file:///cache/a.jpg", progress, signal)).rejects.toEqual(new PutFailedError(0));
  });
});
