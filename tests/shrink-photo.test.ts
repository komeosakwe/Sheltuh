// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodePhoto, photoPreview, preparePhoto, shrinkPhoto } from "@/components/event-album/shrink-photo";
import { AlbumPhotoPrepError } from "@/lib/event-album-failures";

/**
 * The browser's shrinking (components/event-album/shrink-photo.ts). jsdom has no image decoder or canvas, so the
 * decode path runs against a fake createImageBitmap and a fake 2D canvas that records what was drawn: the
 * orientation option, the fallbacks when a browser refuses it, and that the canvas is emptied afterwards.
 */

interface FakeBitmap {
  width: number;
  height: number;
  close: () => void;
}

const drawn: { width: number; height: number }[] = [];
/** Properties jsdom doesn't have (img.decode, URL.createObjectURL), set for a test and put back after. */
const restores: (() => void)[] = [];
function stubProp<T extends object>(target: T, key: string, value: unknown) {
  const had = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, writable: true, value });
  restores.push(() => {
    if (had) Object.defineProperty(target, key, had);
    else delete (target as Record<string, unknown>)[key];
  });
}
const stubDecode = (run: () => Promise<void>) => stubProp(HTMLImageElement.prototype, "decode", run);
const stubObjectUrls = (create: () => string, revoke: (url: string) => void = () => undefined) => {
  stubProp(URL, "createObjectURL", create);
  stubProp(URL, "revokeObjectURL", revoke);
};
const canvases: HTMLCanvasElement[] = [];
let toBlobSize = 1000;

beforeEach(() => {
  drawn.length = 0;
  canvases.length = 0;
  toBlobSize = 1000;
  const createElement = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tag: string, options?: ElementCreationOptions) => {
    const element = createElement(tag, options);
    if (tag === "canvas") canvases.push(element as HTMLCanvasElement);
    return element;
  });
  // A 2D context that records the canvas's size at each draw (jsdom has none).
  stubProp(HTMLCanvasElement.prototype, "getContext", function getContext(this: HTMLCanvasElement) {
    return {
      fillStyle: "",
      fillRect: () => undefined,
      drawImage: () => drawn.push({ width: this.width, height: this.height }),
    };
  });
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done: BlobCallback, type?: string) => {
    done(new Blob([new Uint8Array(toBlobSize)], { type }));
  });
});

afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const jpeg = (name = "IMG_0001.jpg") => new File([new Uint8Array([1, 2, 3])], name, { type: "image/jpeg" });

function bitmap(width: number, height: number): FakeBitmap & { closed: boolean } {
  const b = { width, height, closed: false, close: () => (b.closed = true) };
  return b;
}

describe("shrinking a photo in the browser", () => {
  it("decodes with the photo's own orientation, fits it inside 2048, and gives the bitmap and canvas back", async () => {
    const decoded = bitmap(4032, 3024);
    const create = vi.fn(async () => decoded);
    vi.stubGlobal("createImageBitmap", create);
    const blob = await shrinkPhoto(jpeg());
    expect(create).toHaveBeenCalledWith(expect.any(File), { imageOrientation: "from-image" });
    expect(drawn).toEqual([{ width: 2048, height: 1536 }]);
    expect(blob.type).toBe("image/jpeg");
    expect(decoded.closed).toBe(true);
    expect(canvases.map((c) => [c.width, c.height])).toEqual([[0, 0]]);
  });

  it("a browser that throws a TypeError for the orientation option is asked again without it", async () => {
    const create = vi.fn().mockRejectedValueOnce(new TypeError("imageOrientation")).mockResolvedValueOnce(bitmap(800, 600));
    vi.stubGlobal("createImageBitmap", create);
    await shrinkPhoto(jpeg());
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1]).toHaveLength(1);
    expect(drawn).toEqual([{ width: 800, height: 600 }]);
  });

  it("when createImageBitmap can't, an <img> decodes it (and its object URL is revoked)", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new TypeError("nope")));
    const revoke = vi.fn();
    stubObjectUrls(() => "blob:x", revoke);
    stubDecode(async () => undefined);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(3000);
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(1000);
    const decoded = await decodePhoto(jpeg());
    expect([decoded.width, decoded.height]).toEqual([3000, 1000]);
    decoded.release();
    expect(revoke).toHaveBeenCalledWith("blob:x");
  });

  it("a HEIC this browser can't open says so; anything else unreadable is not a photo; too big after shrinking is too large", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new DOMException("bad", "InvalidStateError")));
    stubDecode(() => Promise.reject(new DOMException("bad", "EncodingError")));
    stubObjectUrls(() => "blob:x");
    await expect(shrinkPhoto(new File([], "IMG_1.HEIC", { type: "image/heic" }))).rejects.toMatchObject({ problem: "heic" });
    await expect(shrinkPhoto(jpeg())).rejects.toMatchObject({ problem: "unreadable" });
    await expect(shrinkPhoto(new File(["x"], "notes.txt", { type: "text/plain" }))).rejects.toBeInstanceOf(AlbumPhotoPrepError);

    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap(2048, 2048)));
    toBlobSize = 9 * 1024 * 1024;
    await expect(shrinkPhoto(jpeg())).rejects.toMatchObject({ problem: "too_large" });
    expect(canvases.every((c) => c.width === 0 && c.height === 0)).toBe(true);
  });

  it("the queue's prepare gives the body, its exact size and type", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap(100, 50)));
    const prepared = await preparePhoto(jpeg());
    expect(prepared).toMatchObject({ sizeBytes: 1000, contentType: "image/jpeg" });
    expect(prepared.body.size).toBe(1000);
  });

  it("previews are a 144 px copy, never the original; null when it can't be made", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap(4000, 3000)));
    stubObjectUrls(() => "blob:small");
    expect(await photoPreview(jpeg())).toBe("blob:small");
    expect(drawn).toEqual([{ width: 144, height: 108 }]);
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new DOMException("bad", "InvalidStateError")));
    stubDecode(() => Promise.reject(new DOMException("bad", "EncodingError")));
    expect(await photoPreview(new File([], "a.heic", { type: "image/heic" }))).toBeNull();
  });
});
