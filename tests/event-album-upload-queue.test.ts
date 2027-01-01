import { describe, expect, it, vi } from "vitest";
import type { EventAlbumUpload, EventPhoto } from "@/lib/api/types";
import { AlbumPhotoPrepError, albumFailureText, classifyAlbumError, type AlbumErrorInfo } from "@/lib/event-album-failures";
import {
  ALBUM_UPLOAD_WORDS,
  AlbumUploadQueue,
  CLAIM_RETRY_WAIT_MS,
  UPLOAD_CLAIM_USABLE_MS,
  UPLOAD_URL_USABLE_MS,
  type AlbumUploadQueueDeps,
  type PreparedAlbumPhoto,
} from "@/lib/event-album-upload-queue";

/**
 * The shared upload queue (lib/event-album-upload-queue.ts) with a platform of its own: errors are plain objects read
 * by a test reader, "files" are strings, and the clock and timers are this test's. The web's wiring is tested in
 * tests/EventAlbum.test.tsx.
 */

type Fake = { http: number; code?: string } | { put: number } | "offline" | "session";
class FakeError extends Error {
  constructor(public readonly fake: Fake) {
    super(JSON.stringify(fake));
  }
}
const read = (error: unknown): AlbumErrorInfo => {
  if (!(error instanceof FakeError)) return { type: "unknown" };
  const f = error.fake;
  if (f === "offline") return { type: "offline" };
  if (f === "session") return { type: "session" };
  if ("put" in f) return { type: "put", status: f.put };
  return { type: "http", status: f.http, ...(f.code ? { code: f.code } : {}) };
};
const http = (status: number, code?: string) => new FakeError({ http: status, code });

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

/** A clock that only moves when told, and timers that run when the clock passes them. */
function fakeTimers() {
  let now = Date.parse("2026-11-14T10:00:00.000Z");
  let due: { at: number; run: () => void; handle: number }[] = [];
  let next = 0;
  const waits: number[] = [];
  return {
    waits,
    timers: {
      now: () => now,
      setTimeout: (run: () => void, ms: number) => {
        waits.push(ms);
        next += 1;
        due.push({ at: now + ms, run, handle: next });
        return next;
      },
      clearTimeout: (handle: unknown) => {
        due = due.filter((d) => d.handle !== handle);
      },
    },
    advance(ms: number) {
      now += ms;
      const ready = due.filter((d) => d.at <= now);
      due = due.filter((d) => d.at > now);
      for (const d of ready) d.run();
    },
  };
}

/** A queue with every step answering at once; override what a test needs. */
function setup(over: Partial<AlbumUploadQueueDeps<string, string>> = {}) {
  let n = 0;
  const clock = fakeTimers();
  const deps: AlbumUploadQueueDeps<string, string> = {
    prepare: vi.fn(async (f: string): Promise<PreparedAlbumPhoto<string>> => ({ body: `small-${f}`, sizeBytes: 5, contentType: "image/jpeg" })),
    createUpload: vi.fn(async (): Promise<EventAlbumUpload> => {
      n += 1;
      return {
        uploadId: `u${n}`,
        url: `https://r2.example/${n}`,
        headers: { "content-type": "image/jpeg" },
        // As the server's clock has it: this device's clock may be hours off, and it's never compared.
        expiresAt: "2020-01-01T00:00:00.000Z",
        maxBytes: 1,
      };
    }),
    put: vi.fn(async (_u, _p, { onProgress }) => onProgress(1)),
    claim: vi.fn(async ({ uploadId }) => photo(`p-${uploadId}`)),
    classify: (error) => classifyAlbumError(error, read, "upload"),
    timers: clock.timers,
    release: vi.fn(),
    discard: vi.fn(),
    concurrency: 2,
    ...over,
  };
  const queue = new AlbumUploadQueue(deps);
  const added: EventPhoto[] = [];
  const finished: { added: number; failed: number }[] = [];
  queue.listen({ onAdded: (p) => added.push(p), onFinished: (r) => finished.push(r) });
  return { queue, deps, added, finished, clock };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
async function flush() {
  for (let i = 0; i < 20; i += 1) await settle();
}

describe("AlbumUploadQueue (shared)", () => {
  it("prepares, asks for an address, PUTs and claims each photo with its caption; says when the batch is done", async () => {
    const { queue, deps, added, finished } = setup();
    queue.start([{ file: "a.jpg", name: "a.jpg", caption: "  The queue at 8 " }, { file: "b.jpg" }]);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledWith({ contentType: "image/jpeg", sizeBytes: 5 });
    expect(deps.put).toHaveBeenCalledWith(expect.objectContaining({ uploadId: "u1" }), { body: "small-a.jpg", sizeBytes: 5, contentType: "image/jpeg" }, expect.anything());
    expect(deps.claim).toHaveBeenCalledWith({ uploadId: "u1", caption: "The queue at 8" });
    expect(deps.claim).toHaveBeenCalledWith({ uploadId: "u2" });
    expect(added.map((p) => p.photoId)).toEqual(["p-u1", "p-u2"]);
    expect(finished).toEqual([{ added: 2, failed: 0 }]);
    const snap = queue.getSnapshot();
    expect([snap.running, snap.done, snap.fraction]).toEqual([false, 2, 1]);
    expect(snap.items[0]).toMatchObject({ name: "a.jpg", upload: { uploadId: "u1", url: "https://r2.example/1", putDone: true } });
    expect(deps.discard).toHaveBeenCalledTimes(2);
  });

  it("uses an address just handed out even when this device's clock is past its expiresAt", async () => {
    const { queue, deps } = setup();
    queue.start([{ file: "a.jpg" }]);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(1);
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("runs two at a time", async () => {
    const gates: (() => void)[] = [];
    const { queue, deps } = setup({ put: vi.fn(() => new Promise<void>((resolve) => gates.push(resolve))) });
    queue.start([{ file: "a" }, { file: "b" }, { file: "c" }]);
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

  it("asks for a new address once, silently, when the storage refuses the PUT", async () => {
    const put = vi.fn().mockRejectedValueOnce(new FakeError({ put: 403 })).mockResolvedValue(undefined);
    const { queue, deps } = setup({ put });
    queue.start([{ file: "a" }]);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(2);
    expect(deps.claim).toHaveBeenCalledWith({ uploadId: "u2" });
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("claims again once after a short wait when the storage hadn't finished (409 upload_not_received)", async () => {
    const claim = vi.fn().mockRejectedValueOnce(http(409, "upload_not_received")).mockResolvedValue(photo("p1"));
    const { queue, clock } = setup({ claim });
    queue.start([{ file: "a" }]);
    await flush();
    expect(clock.waits).toEqual([CLAIM_RETRY_WAIT_MS]);
    expect(claim).toHaveBeenCalledTimes(1);
    clock.advance(CLAIM_RETRY_WAIT_MS);
    await flush();
    expect(claim).toHaveBeenCalledTimes(2);
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("starts a used-up upload again from a new address, once (410 upload_gone)", async () => {
    const claim = vi.fn().mockRejectedValueOnce(http(410, "upload_gone")).mockResolvedValue(photo("p1"));
    const { queue, deps } = setup({ claim });
    queue.start([{ file: "a" }]);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(2);
    expect(claim).toHaveBeenLastCalledWith({ uploadId: "u2" });
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("Try again after a failed claim goes straight to the claim: the bytes are already there", async () => {
    const claim = vi.fn().mockRejectedValueOnce(new FakeError("offline")).mockResolvedValue(photo("p1"));
    const { queue, deps } = setup({ claim });
    queue.start([{ file: "a" }]);
    await flush();
    const [item] = queue.getSnapshot().items;
    expect(item).toMatchObject({ status: "failed", upload: { uploadId: "u1", putDone: true } });
    expect(item.failure).toMatchObject({ kind: "offline", final: false });
    queue.retry(item.id);
    await flush();
    expect(deps.prepare).toHaveBeenCalledTimes(1);
    expect(deps.createUpload).toHaveBeenCalledTimes(1);
    expect(deps.put).toHaveBeenCalledTimes(1);
    expect(claim).toHaveBeenLastCalledWith({ uploadId: "u1" });
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("Try again after a failed PUT reuses the address while it's usable, and asks for a new one after", async () => {
    const put = vi.fn().mockRejectedValueOnce(new FakeError({ put: 0 })).mockRejectedValueOnce(new FakeError({ put: 0 })).mockResolvedValue(undefined);
    const { queue, deps, clock } = setup({ put });
    queue.start([{ file: "a" }]);
    await flush();
    const id = queue.getSnapshot().items[0].id;
    expect(queue.getSnapshot().items[0].failure).toMatchObject({ kind: "unreachable", final: false });
    // Soon after: the same address.
    clock.advance(60_000);
    queue.retry(id);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[1][0]).toMatchObject({ uploadId: "u1" });
    // Past its usable time on this clock: a new one.
    clock.advance(UPLOAD_URL_USABLE_MS);
    queue.retry(id);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(2);
    expect(put.mock.calls[2][0]).toMatchObject({ uploadId: "u2" });
    expect(queue.getSnapshot().done).toBe(1);
  });

  it("a PUT done more than the claim's hour ago starts again rather than claiming a dead upload", async () => {
    const claim = vi.fn().mockRejectedValueOnce(new FakeError("offline")).mockResolvedValue(photo("p1"));
    const { queue, deps, clock } = setup({ claim });
    queue.start([{ file: "a" }]);
    await flush();
    clock.advance(UPLOAD_CLAIM_USABLE_MS);
    queue.retry(queue.getSnapshot().items[0].id);
    await flush();
    expect(deps.createUpload).toHaveBeenCalledTimes(2);
    expect(claim).toHaveBeenLastCalledWith({ uploadId: "u2" });
  });

  it("a photo it can't prepare fails with its own words, final; the rest go on", async () => {
    const prepare = vi.fn(async (f: string): Promise<PreparedAlbumPhoto<string>> => {
      if (f.endsWith(".heic")) throw new AlbumPhotoPrepError("heic");
      return { body: f, sizeBytes: 1, contentType: "image/jpeg" };
    });
    const { queue } = setup({ prepare });
    queue.start([{ file: "a.heic" }, { file: "b.jpg" }]);
    await flush();
    const [heic, jpg] = queue.getSnapshot().items;
    expect(heic.status).toBe("failed");
    expect(heic.failure).toMatchObject({ kind: "heic", final: true });
    expect(albumFailureText(heic.failure ?? { words: "uploadOther" })).toMatch(/HEIC/);
    expect(jpg.status).toBe("done");
  });

  it("a final failure that stops the batch (the album full) fails what's waiting with the same reason; Try again leaves them", async () => {
    const claim = vi.fn().mockRejectedValue(http(409, "album_full"));
    const { queue, deps } = setup({ claim, concurrency: 1 });
    queue.start([{ file: "a" }, { file: "b" }, { file: "c" }]);
    await flush();
    expect(claim).toHaveBeenCalledTimes(1);
    expect(queue.getSnapshot().items.map((i) => [i.status, i.failure?.kind])).toEqual([
      ["failed", "album_full"],
      ["failed", "album_full"],
      ["failed", "album_full"],
    ]);
    queue.retryFailed();
    await flush();
    expect(deps.prepare).toHaveBeenCalledTimes(1);
  });

  it("the daily limit (429) and the member's cap stop the batch, final", async () => {
    for (const [error, kind] of [
      [http(429), "rate_limited"],
      [http(409, "member_full"), "member_full"],
    ] as const) {
      const { queue } = setup({ createUpload: vi.fn().mockRejectedValue(error), concurrency: 1 });
      queue.start([{ file: "a" }, { file: "b" }]);
      await flush();
      expect(queue.getSnapshot().items.map((i) => [i.failure?.kind, i.failure?.final])).toEqual([
        [kind, true],
        [kind, true],
      ]);
    }
  });

  it("an expired session fails the rest too, marked, so signing in again retries them all", async () => {
    const createUpload = vi
      .fn()
      .mockRejectedValueOnce(new FakeError("session"))
      .mockResolvedValue({ uploadId: "u9", url: "x", headers: {}, expiresAt: "", maxBytes: 1 });
    const { queue } = setup({ createUpload, concurrency: 1 });
    queue.start([{ file: "a" }, { file: "b" }]);
    await flush();
    expect(queue.getSnapshot().sessionExpired).toBe(true);
    queue.retryFailed();
    await flush();
    expect(queue.getSnapshot().done).toBe(2);
  });

  it("Cancel stops what's waiting and being PUT (they leave); a photo whose claim was sent finishes", async () => {
    let finishClaim: (p: EventPhoto) => void = () => undefined;
    const put = vi.fn((_u: EventAlbumUpload, p: PreparedAlbumPhoto<string>, { signal }: { signal: AbortSignal }) =>
      p.body === "small-a"
        ? Promise.resolve()
        : new Promise<void>((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(Object.assign(new Error("Aborted"), { name: "AbortError" })));
          }),
    );
    const claim = vi.fn(() => new Promise<EventPhoto>((resolve) => (finishClaim = resolve)));
    const { queue, added, finished, deps } = setup({ put, claim });
    queue.start([
      { file: "a", preview: "blob:a" },
      { file: "b", preview: "blob:b" },
      { file: "c", preview: "blob:c" },
    ]);
    await flush();
    expect(queue.getSnapshot().items.map((i) => i.status)).toEqual(["adding", "uploading", "waiting"]);
    expect(queue.cancel()).toEqual({ cancelled: 2, finishing: 1 });
    expect(queue.getSnapshot().items.map((i) => i.status)).toEqual(["adding"]);
    expect(deps.release).toHaveBeenCalledWith("blob:b");
    expect(deps.release).toHaveBeenCalledWith("blob:c");
    finishClaim(photo("p-a"));
    await flush();
    expect(added.map((p) => p.photoId)).toEqual(["p-a"]);
    expect(queue.getSnapshot().items.map((i) => i.status)).toEqual(["done"]);
    expect(finished).toEqual([{ added: 1, failed: 0 }]);
    expect(ALBUM_UPLOAD_WORDS.finishing(1)).toMatch(/finish/);
  });

  it("dispose stops and empties it (answers on their way are dropped); reopened it works again", async () => {
    let finishClaim: (p: EventPhoto) => void = () => undefined;
    const claim = vi
      .fn()
      .mockImplementationOnce(() => new Promise<EventPhoto>((resolve) => (finishClaim = resolve)))
      .mockResolvedValue(photo("p2"));
    const { queue, added } = setup({ claim, concurrency: 1 });
    queue.start([{ file: "a" }]);
    await flush();
    queue.dispose();
    expect(queue.getSnapshot().items).toEqual([]);
    finishClaim(photo("late"));
    await flush();
    expect(added).toEqual([]);
    queue.reopen();
    queue.start([{ file: "b" }]);
    await flush();
    expect(queue.getSnapshot().done).toBe(1);
    expect(added.map((p) => p.photoId)).toEqual(["p2"]);
  });
});
