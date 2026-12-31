/**
 * QR detection for the door scanner (docs/design/check-in.md §5.A3).
 *
 * Uses the browser's own BarcodeDetector when it can read QR codes (Chrome on
 * Android). Otherwise (iPhone Safari, Firefox, most desktops) it loads the
 * `barcode-detector` ponyfill (ZXing-C++ compiled to WebAssembly) with a
 * dynamic import, so only this page ever downloads it, and points the
 * `.wasm` at our own copy under public/vendor/zxing-wasm/<version>/ instead
 * of the library's default CDN: no third-party request at the door.
 */

import type { DetectedBox } from "./frame-dedupe";
import { DOOR_TIMING } from "./timing";
import { within } from "./within";

/** Where a decoded code sits in the frame, in the source's pixels (declared in frame-dedupe.ts, shared with the app). */
export type { DetectedBox };

export interface DetectedCode {
  rawValue: string;
  boundingBox: DetectedBox;
}

/** What the scanner needs: decode the current video frame. */
export interface QrDetector {
  /** "native" or "wasm" (for diagnostics and tests). */
  readonly kind: "native" | "wasm";
  detect(source: HTMLVideoElement): Promise<DetectedCode[]>;
}

/** The scanner couldn't load (the import or the WASM failed): "The scanner couldn't load". */
export class ScannerLoadError extends Error {
  constructor(cause: unknown) {
    super("The QR scanner couldn't load.", { cause });
    this.name = "ScannerLoadError";
  }
}

/** The self-hosted folder (public/vendor/zxing-wasm/). The version is appended. */
export const ZXING_WASM_BASE = "/vendor/zxing-wasm";

/** The URL Emscripten should fetch `file` from: our copy for the `.wasm`, its own default otherwise. */
export function locateZxingFile(version: string, file: string, prefix: string): string {
  return file.endsWith(".wasm") ? `${ZXING_WASM_BASE}/${version}/${file}` : prefix + file;
}

interface NativeDetector {
  detect(source: HTMLVideoElement): Promise<DetectedCode[]>;
}

interface NativeDetectorConstructor {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
}

function isNativeConstructor(value: unknown): value is NativeDetectorConstructor {
  return typeof value === "function" && typeof Reflect.get(value, "getSupportedFormats") === "function";
}

/** The browser's own detector, if it has one that reads QR codes and says so in time. Never throws. */
async function nativeDetector(): Promise<QrDetector | null> {
  const candidate: unknown = typeof globalThis === "undefined" ? undefined : Reflect.get(globalThis, "BarcodeDetector");
  if (!isNativeConstructor(candidate)) return null;
  try {
    const formats = await within(candidate.getSupportedFormats(), DOOR_TIMING.nativeReaderTimeoutMs);
    if (!formats.includes("qr_code")) return null;
    const detector = new candidate({ formats: ["qr_code"] });
    return { kind: "native", detect: (source) => detector.detect(source) };
  } catch {
    return null;
  }
}

async function loadWasmDetector(): Promise<QrDetector> {
  const { BarcodeDetector, prepareZXingModule, ZXING_WASM_VERSION } = await import("barcode-detector/ponyfill");
  // Before the constructor: it starts fetching the .wasm straight away.
  // fireImmediately makes a failed download reject here, not on the first frame.
  await prepareZXingModule({
    overrides: { locateFile: (file: string, prefix: string) => locateZxingFile(ZXING_WASM_VERSION, file, prefix) },
    fireImmediately: true,
  });
  const detector = new BarcodeDetector({ formats: ["qr_code"] });
  return { kind: "wasm", detect: (source) => detector.detect(source) };
}

async function wasmDetector(): Promise<QrDetector> {
  try {
    return await within(loadWasmDetector(), DOOR_TIMING.readerLoadTimeoutMs);
  } catch (error) {
    throw new ScannerLoadError(error);
  }
}

let pending: Promise<QrDetector> | null = null;
/** The browser's own detector stopped working on this page: only ours from now on. */
let nativeFailed = false;

/**
 * A QR detector: native if possible, else the WASM fallback. Loaded once per
 * page; a failed load, or one that never finishes, is forgotten so "Try
 * again" really tries again. Rejects with ScannerLoadError.
 */
export function loadQrDetector(): Promise<QrDetector> {
  if (!pending) {
    pending = (async () => (nativeFailed ? null : await nativeDetector()) ?? (await wasmDetector()))();
    pending.catch(() => {
      pending = null;
    });
  }
  return pending;
}

/**
 * `detector` stopped working (its decodes fail, or never finish): the next
 * load makes a new one, and not the browser's own if that's what failed.
 */
export function dropQrDetector(detector: QrDetector): void {
  if (detector.kind === "native") nativeFailed = true;
  pending = null;
}
