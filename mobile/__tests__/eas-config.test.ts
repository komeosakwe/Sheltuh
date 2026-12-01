import { readFileSync } from "node:fs";
import path from "node:path";

/** eas.json as written, and its parsed form. */
const raw = readFileSync(path.resolve(__dirname, "../eas.json"), "utf8");
const eas = JSON.parse(raw) as {
  cli: Record<string, unknown>;
  build: Record<string, Record<string, unknown> & { env?: Record<string, string> }>;
  submit: Record<string, Record<string, unknown>>;
};

/** Every key and string value anywhere in the file. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, inner]) => [key, ...strings(inner)]);
  return [];
}

describe("eas.json", () => {
  it("has the development, preview and production profiles, each with its EAS environment and APP_PROFILE only", () => {
    expect(Object.keys(eas.build).sort()).toEqual(["development", "preview", "production"]);
    for (const [name, profile] of Object.entries(eas.build)) {
      expect(profile.environment).toBe(name);
      expect(profile.env).toEqual({ APP_PROFILE: name });
    }
    expect(eas.build.development).toMatchObject({ developmentClient: true, distribution: "internal", android: { buildType: "apk" } });
    expect(eas.build.preview).toMatchObject({ distribution: "internal", autoIncrement: true, android: { buildType: "apk" } });
  });

  it("builds production for the store as an app bundle, with remote, auto-incremented versions", () => {
    expect(eas.build.production).toMatchObject({ distribution: "store", autoIncrement: true, android: { buildType: "app-bundle" } });
    expect(eas.build.production.developmentClient).toBeUndefined();
    expect(eas.cli).toMatchObject({ appVersionSource: "remote", requireCommit: true });
  });

  it("submits production to Google Play's internal track as a draft", () => {
    expect(eas.submit.production).toEqual({ android: { track: "internal", releaseStatus: "draft" } });
  });

  it("holds no EXPO_PUBLIC_ value and nothing shaped like a secret (they're EAS environment variables)", () => {
    expect(raw).not.toMatch(/EXPO_PUBLIC_/);
    for (const text of strings(eas)) {
      expect(text).not.toMatch(/^(sb_secret_|sb_publishable_|sk_|rk_|whsec_)/);
      expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\./);
      expect(text).not.toMatch(/https?:\/\//);
    }
  });
});
