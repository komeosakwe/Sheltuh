import { describe, expect, it, vi } from "vitest";
import { AlbumUploadQueue, type UploadQueueDeps } from "@/components/event-album/upload-queue";
import { PhotoPrepError } from "@/components/event-album/shrink-photo";
import { ApiError } from "@/lib/api/client";
import { AlbumPutError } from "@/lib/api/event-album";
import type { EventAlbumUpload, EventPhoto } from "@/lib/api/types";

function file(name: string, type = "image/jpeg") {
  return new File([new Uint8Array([1, 2, 3])], name, { type });
}

function photo(id: string): EventPhoto {
  return {
    photoId: id,
    seq: 1,
    width: 100,
    height: 100,
    addedAt: "2026-11-14T10:00:00.000Z",
    uploader: { chatMemberId: "me", displayName: "Sam K.", isHost: false },
    fromYou: true,
    thumbUrl: "https://r2.example/t",
    fullUrl: "https://r2.example/f",
    downloadUrl: "/api/x",
  };
}

const conflict = (code: string) => new ApiError(409, code, undefined, { code });

/** A queue with every step answering at once; override what a test needs. */
function setup(over: Partial<UploadQueueDeps> = {}) {
  let n = 0;
  const deps: UploadQueueDeps = {
    prepare: vi.fn(async (f: File) => new Blob([f.name], { type: "image/jpeg" })),
    createUpload: vi.fn(async (): Promise<EventAlbumUpload> => {
      n += 1;
      return { uploadId: `u${n}`, url: `https://r2.example/${n}`, headers: { "content-type": "image/jpeg" }, expiresAt: "", maxBytes: 1 };
    }),
    put: vi.fn(async (_u, _b, { onProgress }) => onProgress(1)),
    add: vi.fn(async ({ uploadId }) => photo(`p-${uploadId}`)),
    wait: vi.fn(async () => undefined),
    concurrency: 2,
    ...over,
  };
  const queue = new AlbumUploadQueue(deps);
  const added: EventPhoto[] = [];
  const finished: { added: number; failed: number }[] = [];
  queue.listen({ onAdded: (p) => added.push(p), onFinished: (r) => finished.push(r) });
  return { queue, deps, added, finished };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
async function flush() {
  for (let i = 0; i < 20; i += 1) await settle();
}

describe("AlbumUploadQueue", () => {
  it("shrinks, asks for an address, PUTs and adds each photo with its caption; says when the batch is done", async () => {
    const { queue, deps, added, finished } = setup();
    queue.start([{ file: file("a.jpg"), caption: "  The queue at 8 " }, { file: file("b.jpg") }]);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledWith({ contentType: "image/jpeg", sizeBytes: 5 });
    expect(deps.add).toHaveBeenCalledWith({ uploadId: "u1", caption: "The queue at 8" });
    expect(deps.add).toHaveBeenCalledWith({ uploadId: "u2" });
    expect(added.map((p) => p.photoId)).toEqual(["p-u1", "p-u2"]);
    expect(finished).toEqual([{ added: 2, failed: 0 }]);
    const snap = queue.getSnapshot();
    expect(snap.running).toBe(false);
    expect(snap.done).toBe(2);
    expect(snap.fraction).toBe(1);
  });

  it("runs two at a time", async () => {
    const gates: (() => void)[] = [];
    const { queue, deps } = setup({ put: vi.fn(() => new Promise<void>((resolve) => gates.push(resolve))) });
    queue.start([{ file: file("a.jpg") }, { file: file("b.jpg") }, { file: file("c.jpg") }]);
    await flush();
    expect(deps.put).toHaveBeenCalledTimes(2);
    expect(queue.getSnapshot().items.map((i) => i.status)).toEqual(["uploading", "uploading", "waiting"]);
    gates[0]();
    await flush();
    expect(deps.put).toHaveBeenCalledTimes(3);
    gates[1]();
    gates[2]();
    await flush();
    expect(queue.getSnapshot().done).toBe(3);
  });

  it("asks for a new address once when the storage refuses the PUT (an expired address)", async () => {
    const put = vi.fn().mockRejectedValueOnce(new AlbumPutError(403)).mockResolvedValue(undefined);
    const { queue, deps } = setup({ put });
    queue.start([{ file: file("a.jpg") }]);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(2);
    expect(deps.add).toHaveBeenCalledWith({ uploadId: "u2" });
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("tries the add again once when the storage hadn't finished (409 upload_not_received)", async () => {
    const add = vi.fn().mockRejectedValueOnce(conflict("upload_not_received")).mockResolvedValue(photo("p1"));
    const { queue, deps } = setup({ add });
    queue.start([{ file: file("a.jpg") }]);
    await flush();
    expect(deps.wait).toHaveBeenCalledWith(1500);
    expect(add).toHaveBeenCalledTimes(2);
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("starts a used-up upload again from a new address (410 upload_gone)", async () => {
    const add = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(410, "gone", undefined, { code: "upload_gone" }))
      .mockResolvedValue(photo("p1"));
    const { queue, deps } = setup({ add });
    queue.start([{ file: file("a.jpg") }]);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenLastCalledWith({ uploadId: "u2" });
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("a HEIC the browser can't open fails with its own words and can't be tried again; the rest go on", async () => {
    const prepare = vi.fn(async (f: File) => {
      if (f.name.endsWith(".heic")) throw new PhotoPrepError("heic");
      return new Blob(["x"]);
    });
    const { queue, finished } = setup({ prepare });
    queue.start([{ file: file("IMG_1.heic", "image/heic") }, { file: file("b.jpg") }]);
    await flush();
    const [heic, jpeg] = queue.getSnapshot().items;
    expect(heic.status).toBe("failed");
    expect(heic.failure).toMatchObject({ message: "This browser can’t open HEIC photos. Save it as a JPEG, then add it.", retry: false });
    expect(jpeg.status).toBe("done");
    expect(finished).toEqual([{ added: 1, failed: 1 }]);
  });

  it("the album filling up stops the rest with the same reason", async () => {
    const add = vi.fn().mockRejectedValue(conflict("album_full"));
    const { queue } = setup({ add, concurrency: 1 });
    queue.start([{ file: file("a.jpg") }, { file: file("b.jpg") }, { file: file("c.jpg") }]);
    await flush();
    const snap = queue.getSnapshot();
    expect(snap.failed).toBe(3);
    expect(snap.items.map((i) => i.failure?.message)).toEqual(["The album is full.", "The album is full.", "The album is full."]);
    expect(add).toHaveBeenCalledTimes(1);
  });

  it("429 and the member's cap say why", async () => {
    const add = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(429, "slow down"))
      .mockRejectedValueOnce(conflict("member_full"));
    const { queue } = setup({ add, concurrency: 1 });
    queue.start([{ file: file("a.jpg") }]);
    await flush();
    expect(queue.getSnapshot().items[0].failure?.message).toBe("Too many uploads today. Try again tomorrow.");
    queue.start([{ file: file("b.jpg") }]);
    await flush();
    expect(queue.getSnapshot().items.map((i) => i.failure?.message)).toEqual(["You’ve added 30 photos, the most for one event."]);
  });

  it("a network failure can be tried again, per photo, from where it got to", async () => {
    const put = vi.fn().mockRejectedValueOnce(new AlbumPutError(0)).mockResolvedValue(undefined);
    const { queue, deps, finished } = setup({ put });
    queue.start([{ file: file("a.jpg") }]);
    await flush();
    const failed = queue.getSnapshot().items[0];
    expect(failed.failure).toMatchObject({ message: "Couldn’t upload. Check your connection.", retry: true });
    expect(finished).toEqual([{ added: 0, failed: 1 }]);
    queue.retry(failed.id);
    await flush();
    expect(queue.getSnapshot().items[0].status).toBe("done");
    // The photo was shrunk once.
    expect(deps.prepare).toHaveBeenCalledTimes(1);
    expect(finished).toEqual([
      { added: 0, failed: 1 },
      { added: 1, failed: 0 },
    ]);
  });

  it("an expired session fails the rest too, marked, so signing in again retries them all", async () => {
    const add = vi.fn().mockRejectedValueOnce(new ApiError(401, "expired")).mockResolvedValue(photo("p"));
    const { queue } = setup({ add, concurrency: 1 });
    queue.start([{ file: file("a.jpg") }, { file: file("b.jpg") }]);
    await flush();
    expect(queue.getSnapshot().sessionExpired).toBe(true);
    expect(queue.getSnapshot().failed).toBe(2);
    queue.retryFailed();
    await flush();
    expect(queue.getSnapshot().done).toBe(2);
    expect(queue.getSnapshot().sessionExpired).toBe(false);
  });

  it("Cancel stops what's waiting and on its way; what's done stays; finished once", async () => {
    let hold = false;
    const put = vi.fn((_u: EventAlbumUpload, _b: Blob, { signal }: { signal: AbortSignal }) =>
      hold ? new Promise<void>((_resolve, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))) : Promise.resolve(),
    );
    const { queue, finished, added } = setup({ put, concurrency: 1 });
    queue.start([{ file: file("a.jpg") }]);
    await flush();
    expect(added).toHaveLength(1);
    // A second batch while nothing runs starts a fresh tray.
    hold = true;
    queue.start([{ file: file("b.jpg") }, { file: file("c.jpg") }]);
    await flush();
    expect(queue.getSnapshot().items.map((i) => i.status)).toEqual(["uploading", "waiting"]);
    queue.cancel();
    await flush();
    expect(queue.getSnapshot().items).toEqual([]);
    expect(queue.getSnapshot().running).toBe(false);
    expect(finished).toEqual([
      { added: 1, failed: 0 },
      { added: 0, failed: 0 },
    ]);
  });

  it("dispose stops and empties it; reopened (React's second mount in development) it works again", async () => {
    const { queue, deps, finished } = setup();
    queue.dispose();
    expect(queue.getSnapshot().items).toEqual([]);
    queue.reopen();
    queue.start([{ file: file("a.jpg") }]);
    await settle();
    await settle();
    expect(deps.add).toHaveBeenCalledTimes(1);
    expect(queue.getSnapshot().done).toBe(1);
    expect(finished).toHaveLength(1);
  });
});
