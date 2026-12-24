import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/check-in/detector.ts: native BarcodeDetector when it reads QR codes,
 * otherwise the ponyfill, pointed at our own .wasm before it's constructed.
 */
const ponyfill = {
  prepare: vi.fn(),
  construct: vi.fn(),
};

vi.mock("barcode-detector/ponyfill", () => ({
  ZXING_WASM_VERSION: "9.9.9",
  prepareZXingModule: (...args: unknown[]) => ponyfill.prepare(...args),
  BarcodeDetector: class {
    constructor(options: unknown) {
      ponyfill.construct(options);
    }
    detect() {
      return Promise.resolve([{ rawValue: "SH1:7KQM-2HXD", boundingBox: { x: 0, y: 0, width: 1, height: 1 } }]);
    }
  },
}));

async function freshDetectorModule() {
  vi.resetModules();
  return import("@/lib/check-in/detector");
}

beforeEach(() => {
  ponyfill.prepare.mockReset().mockResolvedValue({});
  ponyfill.construct.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("loadQrDetector", () => {
  it("uses the browser's own detector when it supports qr_code, and never loads the WASM", async () => {
    const created: unknown[] = [];
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        static getSupportedFormats = async () => ["qr_code", "ean_13"];
        constructor(options: unknown) {
          created.push(options);
        }
        detect = async () => [];
      },
    );
    const { loadQrDetector } = await freshDetectorModule();
    const detector = await loadQrDetector();
    expect(detector.kind).toBe("native");
    expect(created).toEqual([{ formats: ["qr_code"] }]);
    expect(ponyfill.prepare).not.toHaveBeenCalled();
  });

  it("falls back to the WASM ponyfill when the native one can't read QR codes, with the .wasm self-hosted", async () => {
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        static getSupportedFormats = async () => ["ean_13"];
      },
    );
    const { loadQrDetector } = await freshDetectorModule();
    const detector = await loadQrDetector();
    expect(detector.kind).toBe("wasm");
    const options = ponyfill.prepare.mock.calls[0][0] as {
      fireImmediately: boolean;
      overrides: { locateFile: (file: string, prefix: string) => string };
    };
    expect(options.fireImmediately).toBe(true);
    expect(options.overrides.locateFile("zxing_reader.wasm", "https://fastly.jsdelivr.net/")).toBe(
      "/vendor/zxing-wasm/9.9.9/zxing_reader.wasm",
    );
    // Prepared before construction (the constructor starts the download).
    expect(ponyfill.prepare.mock.invocationCallOrder[0]).toBeLessThan(ponyfill.construct.mock.invocationCallOrder[0]);
    expect(ponyfill.construct).toHaveBeenCalledWith({ formats: ["qr_code"] });
  });

  it("rejects with ScannerLoadError when the WASM fails, and tries again next time", async () => {
    const { loadQrDetector, ScannerLoadError } = await freshDetectorModule();
    ponyfill.prepare.mockRejectedValueOnce(new Error("404"));
    await expect(loadQrDetector()).rejects.toBeInstanceOf(ScannerLoadError);
    const detector = await loadQrDetector();
    expect(detector.kind).toBe("wasm");
    expect(ponyfill.prepare).toHaveBeenCalledTimes(2);
  });

  it("loads once per page", async () => {
    const { loadQrDetector } = await freshDetectorModule();
    const [a, b] = await Promise.all([loadQrDetector(), loadQrDetector()]);
    expect(a).toBe(b);
    expect(ponyfill.prepare).toHaveBeenCalledTimes(1);
  });

  it("the browser's own detector never saying what it reads: ours after 5 seconds, not a wait for ever", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        static getSupportedFormats = () => new Promise(() => {});
      },
    );
    const { loadQrDetector } = await freshDetectorModule();
    const load = loadQrDetector();
    await vi.advanceTimersByTimeAsync(5000);
    expect((await load).kind).toBe("wasm");
  });

  it("a WASM load that never finishes: rejects after 45 seconds, and the next try starts again", async () => {
    vi.useFakeTimers();
    const { loadQrDetector, ScannerLoadError } = await freshDetectorModule();
    ponyfill.prepare.mockReturnValueOnce(new Promise(() => {}));
    const failed = expect(loadQrDetector()).rejects.toBeInstanceOf(ScannerLoadError);
    await vi.advanceTimersByTimeAsync(45_000);
    await failed;
    expect((await loadQrDetector()).kind).toBe("wasm");
    expect(ponyfill.prepare).toHaveBeenCalledTimes(2);
  });
});

describe("dropQrDetector", () => {
  it("a browser's own detector that stopped working is replaced by ours", async () => {
    vi.stubGlobal(
      "BarcodeDetector",
      class {
        static getSupportedFormats = async () => ["qr_code"];
      },
    );
    const { loadQrDetector, dropQrDetector } = await freshDetectorModule();
    const native = await loadQrDetector();
    expect(native.kind).toBe("native");
    dropQrDetector(native);
    expect((await loadQrDetector()).kind).toBe("wasm");
  });

  it("ours is replaced by a new one", async () => {
    const { loadQrDetector, dropQrDetector } = await freshDetectorModule();
    const first = await loadQrDetector();
    dropQrDetector(first);
    expect(await loadQrDetector()).not.toBe(first);
    expect(ponyfill.prepare).toHaveBeenCalledTimes(2);
  });
});
