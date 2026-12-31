// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ImageError, prepareEventImage } from "@/lib/image";
import { MIN_POSTER_WIDTH, POSTER_TOO_NARROW } from "@/lib/listing-requirements";

// lib/image.ts prepareEventImage's `minWidth` (an organiser's poster, lib/listing-requirements.ts): checked in the
// browser before upload. Without it (an admin's photo, extra photos, logos) any width is taken, as before.
describe("prepareEventImage: a poster's width", () => {
  const drawImage = vi.fn();
  let bitmap = { width: 1200, height: 800, close: vi.fn() };
  let decodable = true;

  beforeEach(() => {
    drawImage.mockReset();
    decodable = true;
    bitmap = { width: 1200, height: 800, close: vi.fn() };
    vi.stubGlobal("createImageBitmap", async () => {
      if (!decodable) throw new Error("can't decode");
      return bitmap;
    });
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      fillStyle: "",
      fillRect: vi.fn(),
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (callback) {
      callback(new Blob([new Uint8Array(1000)], { type: "image/jpeg" }));
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const file = (size = 10) => new File([new Uint8Array(size)], "poster.jpg", { type: "image/jpeg" });
  const poster = { minWidth: MIN_POSTER_WIDTH, narrowMessage: POSTER_TOO_NARROW };

  it("refuses a photo narrower than 720 px, saying so", async () => {
    bitmap = { width: 719, height: 1000, close: vi.fn() };
    const picked = prepareEventImage(file(), poster);
    await expect(picked).rejects.toThrow(ImageError);
    await expect(prepareEventImage(file(), poster)).rejects.toThrow("This photo is too small. Choose one at least 720 pixels wide.");
    expect(bitmap.close).toHaveBeenCalled();
    expect(drawImage).not.toHaveBeenCalled();
  });

  it("takes one exactly 720 px wide, and any width without minWidth", async () => {
    bitmap = { width: 720, height: 400, close: vi.fn() };
    await expect(prepareEventImage(file(), poster)).resolves.toBeInstanceOf(Blob);
    bitmap = { width: 300, height: 200, close: vi.fn() };
    await expect(prepareEventImage(file())).resolves.toBeInstanceOf(Blob);
  });

  it("never shrinks a tall poster below 720 px wide (its long edge may then pass 1600)", async () => {
    bitmap = { width: 1080, height: 3240, close: vi.fn() };
    await prepareEventImage(file(3 * 1024 * 1024), poster);
    // 1600 / 3240 would make it 533 wide: 720 / 1080 keeps it a poster.
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 720, 2160);
    drawImage.mockReset();
    // Without minWidth, as before: the long edge to 1600.
    await prepareEventImage(file(3 * 1024 * 1024));
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 0, 533, 1600);
  });

  it("a file the browser can't read isn't checked (passed through when small enough)", async () => {
    decodable = false;
    const small = file();
    await expect(prepareEventImage(small, poster)).resolves.toBe(small);
  });
});
