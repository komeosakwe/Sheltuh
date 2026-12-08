import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_LINKS_CACHE_CONTROL,
  STORE_APP_ID,
  androidCertFingerprints,
  appleAppSiteAssociationRoute,
  appleTeamId,
  assetLinksRoute,
} from "@/lib/server/handlers/app-links";

/**
 * The app-links files (lib/server/handlers/app-links.ts): off (404, never
 * cached) until their variable is set and valid, then JSON for an hour. The
 * values here are made up: a Team ID and certificate fingerprints are not
 * secrets, but no real one is used.
 */

const TEAM_ID = "ABCDE12345";
/** A fingerprint from hex digits, as keytool prints it: pairs joined by colons. */
const fingerprint = (hex: string) => (hex.match(/../g) ?? []).join(":");
const UPLOAD_KEY = fingerprint("0123456789ABCDEF".repeat(4));
const PLAY_KEY = fingerprint("FEDCBA9876543210".repeat(4));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function expectOff(res: Response) {
  expect(res.status).toBe(404);
  expect(res.headers.get("cache-control")).toBe("private, no-store");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(await res.json()).toEqual({ error: "Not found." });
}

function expectServedFile(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/json");
  expect(res.headers.get("cache-control")).toBe(APP_LINKS_CACHE_CONTROL);
  expect(APP_LINKS_CACHE_CONTROL).toBe("public, max-age=3600");
  expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  expect(res.headers.get("location")).toBeNull();
  expect(res.redirected).toBe(false);
}

describe("the store app's id", () => {
  it("is mobile/app.config.ts's APP_ID, and the development build's id is never served", () => {
    const source = readFileSync(path.resolve(import.meta.dirname, "../mobile/app.config.ts"), "utf8");
    expect(source).toMatch(new RegExp(`^export const APP_ID = "${STORE_APP_ID.replace(/\./g, "\\.")}";$`, "m"));
    const dev = /^export const DEV_APP_ID = "([^"]+)";$/m.exec(source)?.[1];
    expect(dev).toBeTruthy();
    expect(dev).not.toBe(STORE_APP_ID);
  });
});

describe("apple-app-site-association", () => {
  it("is a 404, never cached, while APPLE_TEAM_ID is unset or blank", async () => {
    vi.stubEnv("APPLE_TEAM_ID", undefined);
    await expectOff(await appleAppSiteAssociationRoute());
    vi.stubEnv("APPLE_TEAM_ID", "");
    await expectOff(await appleAppSiteAssociationRoute());
    vi.stubEnv("APPLE_TEAM_ID", "   ");
    await expectOff(await appleAppSiteAssociationRoute());
  });

  it("is a 404 for a value that isn't a Team ID", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const value of [
      "abcde12345", // lower case
      "ABCDE1234", // 9
      "ABCDE123456", // 11
      "ABCDE 2345",
      `${TEAM_ID}.${STORE_APP_ID}`, // the whole app id pasted in
      "ABCDE-2345",
      "ABCDÉ12345",
    ]) {
      vi.stubEnv("APPLE_TEAM_ID", value);
      expect(appleTeamId(), value).toBeUndefined();
      await expectOff(await appleAppSiteAssociationRoute());
    }
  });

  it("serves the store app's file: exact JSON, the exclusion first", async () => {
    vi.stubEnv("APPLE_TEAM_ID", ` ${TEAM_ID} `); // surrounding whitespace from a paste is trimmed
    const res = await appleAppSiteAssociationRoute();
    expectServedFile(res);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({
      applinks: {
        details: [
          {
            appIDs: ["ABCDE12345.au.com.sheltuh.app"],
            components: [
              { "/": "/events/*/*", exclude: true },
              { "/": "/events/*" },
              { "/": "/organisers/????????-????-????-????-????????????" },
            ],
          },
        ],
      },
    });
    // Order matters to Apple (first match wins): checked on the raw text, not only the parsed value.
    expect(text.indexOf('"/events/*/*"')).toBeLessThan(text.indexOf('"/events/*"'));
    expect(text).not.toContain(".dev");
    expect(text).not.toContain("webcredentials");
  });

  it("doesn't depend on the Android variable", async () => {
    vi.stubEnv("APPLE_TEAM_ID", TEAM_ID);
    vi.stubEnv("ANDROID_APP_CERT_SHA256", undefined);
    expect((await appleAppSiteAssociationRoute()).status).toBe(200);
    await expectOff(await assetLinksRoute());
  });
});

describe("assetlinks.json", () => {
  it("is a 404, never cached, while ANDROID_APP_CERT_SHA256 is unset or blank", async () => {
    vi.stubEnv("ANDROID_APP_CERT_SHA256", undefined);
    await expectOff(await assetLinksRoute());
    vi.stubEnv("ANDROID_APP_CERT_SHA256", "");
    await expectOff(await assetLinksRoute());
    vi.stubEnv("ANDROID_APP_CERT_SHA256", " , ,");
    await expectOff(await assetLinksRoute());
  });

  it("serves the store package with one fingerprint", async () => {
    vi.stubEnv("ANDROID_APP_CERT_SHA256", UPLOAD_KEY);
    const res = await assetLinksRoute();
    expectServedFile(res);
    expect(await res.json()).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: { namespace: "android_app", package_name: "au.com.sheltuh.app", sha256_cert_fingerprints: [UPLOAD_KEY] },
      },
    ]);
  });

  it("lists several fingerprints, upper case, in order, without duplicates", async () => {
    vi.stubEnv("ANDROID_APP_CERT_SHA256", ` ${UPLOAD_KEY.toLowerCase()} ,${PLAY_KEY},${UPLOAD_KEY}, `);
    const res = await assetLinksRoute();
    expectServedFile(res);
    const [statement] = (await res.json()) as [{ target: { package_name: string; sha256_cert_fingerprints: string[] } }];
    expect(statement.target.package_name).toBe(STORE_APP_ID);
    expect(statement.target.sha256_cert_fingerprints).toEqual([UPLOAD_KEY, PLAY_KEY]);
  });

  it("leaves malformed entries out, and is a 404 when none is valid", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const malformed = [
      "0123456789ABCDEF".repeat(4), // 64 hex digits with no colons
      fingerprint("0123456789ABCDEF".repeat(4) + "00"), // 33 pairs
      UPLOAD_KEY.slice(0, -3), // 31 pairs
      UPLOAD_KEY.replace(/^01/, "0G"), // not hex
      UPLOAD_KEY.replace(/:/g, "-"), // dashes
      `${UPLOAD_KEY}:`, // trailing colon
      "SHA256: " + UPLOAD_KEY, // keytool's label pasted in
      fingerprint("0123456789ABCDEF0123456789ABCDEF01234567"), // a SHA-1 (20 pairs)
      `${UPLOAD_KEY} ${PLAY_KEY}`, // space-separated: one entry, not two
    ];
    for (const value of malformed) {
      vi.stubEnv("ANDROID_APP_CERT_SHA256", value);
      expect(androidCertFingerprints(), value).toEqual([]);
      await expectOff(await assetLinksRoute());
    }

    vi.stubEnv("ANDROID_APP_CERT_SHA256", [malformed[0], PLAY_KEY, malformed[3]].join(","));
    const res = await assetLinksRoute();
    expectServedFile(res);
    const [statement] = (await res.json()) as [{ target: { sha256_cert_fingerprints: string[] } }];
    expect(statement.target.sha256_cert_fingerprints).toEqual([PLAY_KEY]);
  });

  it("doesn't depend on the Apple variable", async () => {
    vi.stubEnv("ANDROID_APP_CERT_SHA256", PLAY_KEY);
    vi.stubEnv("APPLE_TEAM_ID", undefined);
    expect((await assetLinksRoute()).status).toBe(200);
    await expectOff(await appleAppSiteAssociationRoute());
  });
});

describe("configuration problems", () => {
  it("are logged once per instance by the variable's name, never a value", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/server/handlers/app-links");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const badTeam = "abcde12345";
    const badPrint = "DE:AD:BE:EF";
    vi.stubEnv("APPLE_TEAM_ID", badTeam);
    vi.stubEnv("ANDROID_APP_CERT_SHA256", `${badPrint},${UPLOAD_KEY}`);
    for (let i = 0; i < 3; i++) {
      await fresh.appleAppSiteAssociationRoute();
      await fresh.assetLinksRoute();
    }
    expect(log).toHaveBeenCalledTimes(2);
    const lines = log.mock.calls.map((call) => call.join(" "));
    expect(lines.some((line) => line.includes("APPLE_TEAM_ID"))).toBe(true);
    expect(lines.some((line) => line.includes("ANDROID_APP_CERT_SHA256") && line.includes("1 entry"))).toBe(true);
    for (const line of lines) {
      expect(line).not.toContain(badTeam);
      expect(line.toUpperCase()).not.toContain(badPrint);
      expect(line).not.toContain(UPLOAD_KEY);
    }
  });

  it("aren't logged while a variable is simply unset", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/server/handlers/app-links");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("APPLE_TEAM_ID", undefined);
    vi.stubEnv("ANDROID_APP_CERT_SHA256", undefined);
    await fresh.appleAppSiteAssociationRoute();
    await fresh.assetLinksRoute();
    expect(log).not.toHaveBeenCalled();
  });
});
