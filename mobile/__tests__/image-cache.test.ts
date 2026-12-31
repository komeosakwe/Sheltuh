import { Image } from "expo-image";
import { forgetPrefetched, IMAGE_CACHE, imageFade, prefetchImages } from "~/ui/image-cache";

describe("image cache", () => {
  let prefetch: jest.SpyInstance;
  beforeEach(() => {
    forgetPrefetched();
    prefetch = jest.spyOn(Image, "prefetch").mockResolvedValue(true);
  });
  afterEach(() => prefetch.mockRestore());

  it("keeps images in memory and on disk, and fades only a first load (none with Reduce Motion)", () => {
    expect(IMAGE_CACHE).toBe("memory-disk");
    expect(imageFade(false)).toEqual({ duration: 150, timing: "ease-out", skipOnCacheHit: "all" });
    expect(imageFade(true)).toBeNull();
  });

  it("asks for each address once, skipping gaps and repeats", async () => {
    expect(prefetchImages(["a", undefined, "b", "a"])).toEqual(["a", "b"]);
    expect(prefetch).toHaveBeenCalledWith(["a", "b"], { cachePolicy: "memory-disk" });
    await Promise.resolve();
    expect(prefetchImages(["a", "b", "c"])).toEqual(["c"]);
    expect(prefetchImages(["a", "c"])).toEqual([]);
    expect(prefetch).toHaveBeenCalledTimes(2);
  });

  it("asks again for a batch that didn't finish or failed", async () => {
    prefetch.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error("offline"));
    prefetchImages(["a"]);
    await new Promise(process.nextTick);
    expect(prefetchImages(["a"])).toEqual(["a"]);
    await new Promise(process.nextTick);
    expect(prefetchImages(["a"])).toEqual(["a"]);
    expect(prefetch).toHaveBeenCalledTimes(3);
  });
});
