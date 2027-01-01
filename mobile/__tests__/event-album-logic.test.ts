import { ApiError } from "~/api/client";
import { NotFoundError } from "~/api/events";
import { AlbumFeed } from "~/fan/album/album-feed";
import {
  albumVisible,
  addedLine,
  entryPhotosLine,
  noRoomText,
  noticeLine,
  pickLimit,
  tileLabel,
  uploadErrorKind,
} from "~/fan/album/album-words";
import { UploadQueue, type PickedPhoto, type UploadSteps } from "~/fan/album/upload-queue";
import { fitInside, preparePhoto, putPhoto } from "~/fan/album/upload-steps";
import type { EventAlbumPage, EventAlbumSummary, EventAlbumUpload, EventChatState, EventPhoto } from "~/shared";
import { eventId } from "./fan-fixtures";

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
    expect(noticeLine(summary(), NOW, "Australia/Melbourne")).toBe("For people at this event. Ask before you post someone. Deleted on 13 Feb.");
    expect(noticeLine(summary(), new Date("2026-11-18T00:00:00.000Z"), "Australia/Melbourne")).toBe("Adding photos closed on Wed 18 Nov. Deleted on 13 Feb.");
  });

  it("offers at most 10 at once, and says why none can be added", () => {
    expect(pickLimit(summary())).toBe(10);
    expect(pickLimit(summary({ uploadsLeft: 3 }))).toBe(3);
    expect(pickLimit(summary({ uploadsLeft: 0 }))).toBe(0);
    expect(noRoomText(summary({ uploadsLeft: 0, yourPhotoCount: 30 }), NOW)).toBe("You’ve added 30 photos, the most for one event.");
    expect(noRoomText(summary({ uploadsLeft: 0, photoCount: 1000 }), NOW)).toBe("This album is full.");
    expect(noRoomText(summary({ uploadsLeft: 0 }), new Date("2026-11-18T00:00:00.000Z"))).toBe("Adding photos has closed.");
  });

  it("reads each refusal of an upload as the tray's words", () => {
    const refused = (status: number, code?: string) => new ApiError(status, "No.", undefined, code ? { code } : undefined);
    expect(uploadErrorKind(refused(0))).toBe("network");
    expect(uploadErrorKind(refused(400, "unsupported_photo"))).toBe("unusable");
    expect(uploadErrorKind(refused(409, "album_full"))).toBe("albumFull");
    expect(uploadErrorKind(refused(409, "member_full"))).toBe("memberFull");
    expect(uploadErrorKind(refused(409, "uploads_closed"))).toBe("closed");
    expect(uploadErrorKind(refused(409, "album_off"))).toBe("albumOff");
    expect(uploadErrorKind(refused(413))).toBe("tooLarge");
    expect(uploadErrorKind(refused(429))).toBe("tooMany");
    expect(uploadErrorKind(refused(503, "album_busy"))).toBe("busy");
    expect(uploadErrorKind(refused(503, "album_uploads_off"))).toBe("off");
    expect(uploadErrorKind(refused(503, "album_storage_unavailable"))).toBe("network");
    expect(uploadErrorKind(new Error("socket"))).toBe("network");
  });

  it("shows the album's way in only to members and the host, with the build's switch on", () => {
    expect(albumVisible(chat())).toBe(true);
    expect(albumVisible(chat({ album: undefined }))).toBe(false);
    expect(albumVisible(chat({ album: summary({ photoCount: null }) }))).toBe(false);
    expect(albumVisible(chat({}, { member: false, canJoin: true }))).toBe(false);
    expect(albumVisible(chat({ album: summary({ enabled: false }) }))).toBe(false);
    expect(albumVisible(chat({ album: summary({ enabled: false }) }, { member: false, isHost: true }))).toBe(true);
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

describe("the album feed", () => {
  const page = (items: EventPhoto[], more: Partial<EventAlbumPage> = {}): EventAlbumPage => ({ items, hasMore: false, removedSince: [], serverTime: "2026-11-14T09:00:00.000Z", ...more });

  it("reads the newest page, older ones on request, and drops what went since", async () => {
    const read = jest.fn(async (query: { before?: number; since?: string }): Promise<EventAlbumPage> => {
      if (query.before === 3) return page([photo(2), photo(1)]);
      if (query.since) return page([photo(6), photo(5), photo(4)], { hasMore: true, removedSince: [photo(2).photoId], album: summary({ photoCount: 5 }) });
      return page([photo(5), photo(4), photo(3)], { hasMore: true, album: summary({ photoCount: 5 }) });
    });
    const feed = new AlbumFeed(EVENT, read);
    await feed.load();
    expect(feed.getSnapshot().photos.map((shown) => shown.seq)).toEqual([5, 4, 3]);
    expect(feed.getSnapshot().summary?.photoCount).toBe(5);
    await feed.loadOlder();
    expect(feed.getSnapshot().photos.map((shown) => shown.seq)).toEqual([5, 4, 3, 2, 1]);
    expect(feed.getSnapshot().hasOlder).toBe(false);
    await feed.refresh();
    expect(read).toHaveBeenLastCalledWith({ since: "2026-11-14T09:00:00.000Z" });
    // New photos lead, the older ones shown stay, and what went meanwhile goes.
    expect(feed.getSnapshot().photos.map((shown) => shown.seq)).toEqual([6, 5, 4, 3, 1]);
    expect(feed.getSnapshot().gone.has(photo(2).photoId)).toBe(true);
  });

  it("says why there's nothing to show", async () => {
    const failing = (error: unknown) => new AlbumFeed(EVENT, async () => Promise.reject(error));
    const statusOf = async (error: unknown) => {
      const feed = failing(error);
      await feed.load();
      return feed.getSnapshot().load;
    };
    expect(await statusOf(new NotFoundError())).toEqual({ status: "not-found" });
    expect(await statusOf(new ApiError(503, "Off.", undefined, { code: "event_album_off" }))).toEqual({ status: "unavailable" });
    expect(await statusOf(new ApiError(409, "Off.", undefined, { code: "album_off" }))).toEqual({ status: "off" });
    expect(await statusOf(new ApiError(429, "Busy."))).toEqual({ status: "error", message: "Busy.", busy: true });
  });

  it("keeps what's shown when reading again fails, and starts again when told to", async () => {
    let answer: "ok" | "fail" | "reload" = "ok";
    const read = jest.fn(async (): Promise<EventAlbumPage> => {
      if (answer === "fail") throw new ApiError(0, "Offline.");
      if (answer === "reload") {
        answer = "ok";
        return page([], { reload: true });
      }
      return page([photo(2), photo(1)], { album: summary() });
    });
    const feed = new AlbumFeed(EVENT, read);
    await feed.load();
    answer = "fail";
    await feed.refresh();
    expect(feed.getSnapshot().refreshFailed).toBe(true);
    expect(feed.getSnapshot().photos).toHaveLength(2);
    answer = "reload";
    await feed.refresh();
    expect(feed.getSnapshot().load).toEqual({ status: "ready" });
    expect(feed.getSnapshot().refreshFailed).toBe(false);
  });

  it("moves the counts as photos are added and deleted, and marks hides", async () => {
    const feed = new AlbumFeed(EVENT, async () => page([photo(2), photo(1, { fromYou: true })], { album: summary({ photoCount: 2, yourPhotoCount: 1, uploadsLeft: 29 }) }));
    await feed.load();
    feed.added(photo(3, { fromYou: true }));
    expect(feed.getSnapshot().photos[0]?.seq).toBe(3);
    expect(feed.getSnapshot().summary).toMatchObject({ photoCount: 3, yourPhotoCount: 2, uploadsLeft: 28 });
    feed.removed(photo(1).photoId);
    expect(feed.getSnapshot().summary).toMatchObject({ photoCount: 2, yourPhotoCount: 1 });
    feed.setHidden(photo(2).photoId, true);
    expect(feed.getSnapshot().photos.find((shown) => shown.seq === 2)?.hidden).toBe(true);
    feed.setHidden(photo(2).photoId, false);
    expect(feed.getSnapshot().photos.find((shown) => shown.seq === 2)?.hidden).toBeUndefined();
  });
});

describe("the upload queue", () => {
  const picked = (n: number): PickedPhoto => ({ uri: `file:///picked/${n}.heic`, width: 4032, height: 3024, caption: n === 1 ? " Front left " : "" });
  const address = (n: number, expiresIn = 900_000): EventAlbumUpload => ({
    uploadId: eventId(7000 + n),
    url: `https://r2.example/staged/${n}`,
    headers: { "content-type": "image/jpeg", "content-length": "1000" },
    expiresAt: new Date(Date.now() + expiresIn).toISOString(),
    maxBytes: 8_388_608,
  });
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await settle();
  };

  function steps(overrides: Partial<UploadSteps> = {}) {
    let made = 0;
    const calls = { create: 0, put: [] as string[], add: [] as unknown[], discard: [] as string[] };
    const base: UploadSteps = {
      prepare: async (photo) => ({ uri: photo.uri.replace("/picked/", "/ImageManipulator/").replace(".heic", ".jpg"), size: 1000 }),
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
      wait: async () => undefined,
      ...overrides,
    };
    return { steps: base, calls };
  }

  it("adds each photo in three steps, two at a time, and says the start and the end once", async () => {
    const { steps: s, calls } = steps();
    const added: EventPhoto[] = [];
    const said: string[] = [];
    const queue = new UploadQueue(s, (shown) => added.push(shown), (text) => said.push(text));
    queue.start([picked(1), picked(2), picked(3)]);
    expect(queue.getSnapshot().items.filter((item) => item.status === "working")).toHaveLength(2);
    await flush();
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual(["done", "done", "done"]);
    expect(added).toHaveLength(3);
    // The caption trimmed; none sent for a photo without one.
    expect(calls.add[0]).toEqual({ uploadId: eventId(7001), caption: "Front left" });
    expect(calls.add[1]).toEqual({ uploadId: eventId(7002) });
    expect(said).toEqual(["Adding 3 photos.", "3 photos added."]);
    // The shrunk copies are deleted; the originals never.
    expect(calls.discard).toEqual(["file:///ImageManipulator/1.jpg", "file:///ImageManipulator/2.jpg", "file:///ImageManipulator/3.jpg"]);
    queue.dismiss();
    expect(queue.getSnapshot().items).toHaveLength(0);
  });

  it("says why each failed, tries again only what trying can mend, and keeps the rest", async () => {
    let refuse = true;
    const { steps: s } = steps({
      prepare: async (photo) => (photo.uri.includes("/3.") ? { uri: "file:///ImageManipulator/3.jpg", size: 9_000_000 } : { uri: photo.uri, size: 1000 }),
      put: async (upload) => {
        if (refuse && upload.uploadId === eventId(7002)) throw new ApiError(0, "Offline.");
      },
    });
    const said: string[] = [];
    const queue = new UploadQueue(s, () => undefined, (text) => said.push(text));
    queue.start([picked(1), picked(2), picked(3)]);
    await flush();
    const items = queue.getSnapshot().items;
    expect(items.map((item) => [item.status, item.error])).toEqual([
      ["done", undefined],
      ["failed", "network"],
      ["failed", "tooLarge"],
    ]);
    expect(said.at(-1)).toBe("2 couldn’t be added.");
    refuse = false;
    queue.retry();
    await flush();
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual(["done", "done", "failed"]);
    expect(said.at(-1)).toBe("1 couldn’t be added.");
  });

  it("asks again, without a word, for an address that ran out, an upload that had gone, or a claim made too soon", async () => {
    let creates = 0;
    let claims = 0;
    const { steps: s, calls } = steps({
      create: async () => {
        creates += 1;
        // The first address is all but expired: a fresh one is asked for before the PUT.
        return address(creates, creates === 1 ? 10_000 : 900_000);
      },
      add: async (input) => {
        claims += 1;
        if (claims === 1) throw new ApiError(409, "Not yet.", undefined, { code: "upload_not_received" });
        if (claims === 2) throw new ApiError(410, "Gone.", undefined, { code: "upload_gone" });
        return photo(9, { photoId: input.uploadId });
      },
    });
    const queue = new UploadQueue(s, () => undefined, () => undefined);
    queue.start([picked(1)]);
    await flush();
    expect(queue.getSnapshot().items[0]?.status).toBe("done");
    expect(creates).toBe(3);
    expect(calls.put).toEqual([eventId(7002), eventId(7003)]);
    expect(claims).toBe(3);
  });

  it("stops the rest on Cancel, and pauses in the background", async () => {
    let release: (() => void) | null = null;
    const { steps: s } = steps({
      put: (_upload, _uri, _progress, signal) =>
        new Promise<void>((resolve, reject) => {
          release = resolve;
          signal.addEventListener("abort", () => reject(Object.assign(new Error("Aborted."), { name: "AbortError" })));
        }),
    });
    const queue = new UploadQueue(s, () => undefined, () => undefined);
    queue.start([picked(1), picked(2), picked(3)]);
    await flush();
    queue.pause();
    expect(queue.getSnapshot().paused).toBe(true);
    expect(queue.getSnapshot().items.map((item) => item.status)).toEqual(["waiting", "waiting", "waiting"]);
    queue.resume();
    await flush();
    expect(queue.getSnapshot().items.filter((item) => item.status === "working")).toHaveLength(2);
    queue.cancel();
    expect(queue.getSnapshot().items).toHaveLength(0);
    expect(release).not.toBeNull();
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

  it("PUTs the file with exactly the signed headers, and reads storage's refusal as an error", async () => {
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
    await expect(putPhoto("https://r2.example/put", {}, "file:///cache/a.jpg", progress, signal)).rejects.toMatchObject({ status: 403 });
  });
});
