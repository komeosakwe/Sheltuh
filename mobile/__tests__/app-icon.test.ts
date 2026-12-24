import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";
import appConfig, { PRODUCTION_API_ORIGIN } from "../app.config";

/** The config as eas.json's APP_PROFILE sets it, on the production API (as app-config.test.ts). */
function configFor(profile: "production" | "development"): ExpoConfig {
  const saved = { APP_PROFILE: process.env.APP_PROFILE, EAS_BUILD_PROFILE: process.env.EAS_BUILD_PROFILE, ORIGIN: process.env.EXPO_PUBLIC_API_ORIGIN, MAPS: process.env.GOOGLE_MAPS_ANDROID_API_KEY };
  try {
    process.env.APP_PROFILE = profile;
    delete process.env.EAS_BUILD_PROFILE;
    process.env.EXPO_PUBLIC_API_ORIGIN = PRODUCTION_API_ORIGIN;
    // A production build needs the Android map's key: a made-up one, put together here.
    process.env.GOOGLE_MAPS_ANDROID_API_KEY = ["AI", "za", "Sy0123456789abcdefghijklmnopqrstuvw"].join("");
    return appConfig({ config: {} } as ConfigContext);
  } finally {
    const restore = (name: string, value: string | undefined) => (value === undefined ? delete process.env[name] : (process.env[name] = value));
    restore("APP_PROFILE", saved.APP_PROFILE);
    restore("EAS_BUILD_PROFILE", saved.EAS_BUILD_PROFILE);
    restore("EXPO_PUBLIC_API_ORIGIN", saved.ORIGIN);
    restore("GOOGLE_MAPS_ANDROID_API_KEY", saved.MAPS);
  }
}

const file = (relative: string) => path.resolve(__dirname, "..", relative);
const sha256 = (relative: string) => createHash("sha256").update(readFileSync(file(relative))).digest("hex");

/** A PNG's IHDR: width, height, bit depth and colour type (2 is RGB with no alpha channel, 6 is RGBA). */
function ihdr(relative: string) {
  const png = readFileSync(file(relative));
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect(png.subarray(12, 16).toString("ascii")).toBe("IHDR");
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20), bitDepth: png[24], colourType: png[25] };
}

/** The PNG's chunk types, in order (a tRNS chunk would give an RGB image transparency too). */
function chunkTypes(relative: string): string[] {
  const png = readFileSync(file(relative));
  const types: string[] = [];
  for (let at = 8; at < png.length; at += 12 + png.readUInt32BE(at)) types.push(png.subarray(at + 4, at + 8).toString("ascii"));
  return types;
}

type SplashProps = { image: string; imageWidth: number; resizeMode: string; backgroundColor: string };

function splashOf(config: ExpoConfig): SplashProps {
  const entry = config.plugins?.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-splash-screen");
  if (!Array.isArray(entry)) throw new Error("No expo-splash-screen plugin entry");
  return entry[1] as SplashProps;
}

const BRAND = ["#000000", "#FFFFFF", "#FFFAE7", "#FF4800"];

describe.each(["production", "development"] as const)("the %s app's icon and splash", (profile) => {
  const config = configFor(profile);
  const splash = splashOf(config);
  const images = () => [config.icon, config.android?.adaptiveIcon?.foregroundImage, config.android?.adaptiveIcon?.monochromeImage, splash.image];

  it("resolves an icon, an Android adaptive icon (with a monochrome layer) and a splash", () => {
    expect(config.icon).toEqual(expect.any(String));
    expect(config.android?.adaptiveIcon).toEqual({
      foregroundImage: expect.any(String),
      monochromeImage: expect.any(String),
      backgroundColor: expect.any(String),
    });
    expect(splash).toEqual({ image: expect.any(String), imageWidth: expect.any(Number), resizeMode: "contain", backgroundColor: expect.any(String) });
    expect(splash.imageWidth).toBeGreaterThanOrEqual(120);
    expect(splash.imageWidth).toBeLessThanOrEqual(160);
    expect(BRAND).toContain(config.android?.adaptiveIcon?.backgroundColor);
    expect(BRAND).toContain(splash.backgroundColor);
  });

  it("points at files that exist", () => {
    for (const image of images()) {
      expect(image).toMatch(/^\.\/assets\/images\/.+\.png$/);
      expect(existsSync(file(image!))).toBe(true);
    }
  });

  it("has a 1024×1024 store icon with no alpha channel (the App Store refuses one)", () => {
    expect(ihdr(config.icon!)).toEqual({ width: 1024, height: 1024, bitDepth: 8, colourType: 2 });
    expect(chunkTypes(config.icon!)).not.toContain("tRNS");
    expect(chunkTypes(config.icon!).at(-1)).toBe("IEND");
  });

  it("has 1024×1024 transparent adaptive layers, and a square splash image", () => {
    for (const layer of [config.android?.adaptiveIcon?.foregroundImage, config.android?.adaptiveIcon?.monochromeImage]) {
      expect(ihdr(layer!)).toEqual({ width: 1024, height: 1024, bitDepth: 8, colourType: 6 });
    }
    const { width, height } = ihdr(splash.image);
    expect(width).toBe(height);
    expect(width).toBeGreaterThanOrEqual(3 * splash.imageWidth);
  });
});

describe("the development build's icon", () => {
  it("differs from the store app's in every image and colour, so organisers never confuse the two", () => {
    const production = configFor("production");
    const development = configFor("development");
    expect(development.icon).not.toBe(production.icon);
    expect(sha256(development.icon!)).not.toBe(sha256(production.icon!));
    const adaptive = (config: ExpoConfig) => config.android!.adaptiveIcon!;
    expect(sha256(adaptive(development).foregroundImage!)).not.toBe(sha256(adaptive(production).foregroundImage!));
    expect(sha256(adaptive(development).monochromeImage!)).not.toBe(sha256(adaptive(production).monochromeImage!));
    expect(adaptive(development).backgroundColor).not.toBe(adaptive(production).backgroundColor);
    expect(sha256(splashOf(development).image)).not.toBe(sha256(splashOf(production).image));
    expect(splashOf(development).backgroundColor).not.toBe(splashOf(production).backgroundColor);
  });

  it("keeps the store app black, as the brand asks", () => {
    const production = configFor("production");
    expect(production.android?.adaptiveIcon?.backgroundColor).toBe("#000000");
    expect(splashOf(production).backgroundColor).toBe("#000000");
  });
});
