import { errorJson } from "../http";

/**
 * App links (docs/architecture.md, "App links"): the two files that let the
 * store app open sheltuh.com.au links itself, iOS universal links and Android
 * App Links.
 *
 * - GET /.well-known/apple-app-site-association (no extension; Apple's CDN
 *   fetches it, needs application/json and follows no redirect)
 * - GET /.well-known/assetlinks.json (Android's verifier)
 *
 * No database and no caller: the same file for everyone, in demo and live
 * mode. Each is off (404, `private, no-store`) until its server-only variable
 * is set and valid, then a JSON file cached for an hour. Only the store app
 * is listed, never the development build (`mobile/app.config.ts` APP_ID /
 * DEV_APP_ID).
 *
 * The variables (`.env.example`, docs/DEPLOYMENT.md):
 * - APPLE_TEAM_ID: the Apple Developer Team ID, 10 upper-case letters and
 *   digits. Anything else is the 404.
 * - ANDROID_APP_CERT_SHA256: one or more SHA-256 signing-certificate
 *   fingerprints, comma-separated, each 32 hex pairs joined by colons
 *   (`AB:CD:…`, either case; served upper case, duplicates dropped). In
 *   Production, only Play App Signing's key (docs/architecture.md, "App
 *   links", on why not the EAS upload key). An entry that isn't one is left
 *   out; with none left, the 404.
 *
 * A problem is logged once per instance by the variable's name, never a value.
 */

/** The store app's bundle id and Android package: mobile/app.config.ts APP_ID (tests/app-links.test.ts pins the match). */
export const STORE_APP_ID = "au.com.sheltuh.app";

/** The valid file: an hour in browsers and the fetchers' caches. A new value needs a redeploy anyway. */
export const APP_LINKS_CACHE_CONTROL = "public, max-age=3600";

/** An Apple Developer Team ID: 10 upper-case letters and digits (the same rule as APPLE_WALLET_TEAM_ID). */
const TEAM_ID_PATTERN = /^[A-Z0-9]{10}$/;

/** A SHA-256 certificate fingerprint as keytool, EAS and the Play Console print it: 32 hex pairs joined by colons. */
const FINGERPRINT_PATTERN = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;

/**
 * The URLs the app opens, in order (Apple: the first match wins, and a match
 * with `exclude` stops there, leaving the link on the web):
 * 1. A tracking link (`/events/{slug}?ref={code}`) stays on the web, which
 *    records the `ref` (lib/tracking-ref.ts). `?*` (one or more characters),
 *    not `*`: Apple doesn't document how a query item missing from the URL
 *    meets `*`, and if it counted as an empty value, `*` would exclude every
 *    event link.
 * 2. An event's subpaths (calendar.ics, seats, story-card) stay on the web.
 * 3. The event page, with a non-empty slug (`?*`).
 * 4. An organiser by a UUID-shaped id only, so /organisers/apply, /join
 *    (an invite's token) and /submit stay on the web.
 */
const APPLE_COMPONENTS = [
  { "/": "/events/*", "?": { ref: "?*" }, exclude: true },
  { "/": "/events/*/*", exclude: true },
  { "/": "/events/?*" },
  { "/": "/organisers/????????-????-????-????-????????????" },
] as const;

type Env = Record<string, string | undefined>;

const reported = new Set<string>();

/** Logs a configuration problem once per instance: the message names the variable, never its value. */
function reportOnce(message: string): void {
  if (reported.has(message)) return;
  reported.add(message);
  console.error(`App links: ${message}`);
}

/** APPLE_TEAM_ID when set and valid; otherwise undefined (logged once when set but malformed). */
export function appleTeamId(env: Env = process.env): string | undefined {
  const value = env.APPLE_TEAM_ID?.trim();
  if (!value) return undefined;
  if (!TEAM_ID_PATTERN.test(value)) {
    reportOnce("APPLE_TEAM_ID isn't a Team ID (10 upper-case letters and digits); the apple-app-site-association file is off.");
    return undefined;
  }
  return value;
}

/**
 * The valid fingerprints in ANDROID_APP_CERT_SHA256, upper case, in the
 * order given, without duplicates. Empty when unset or when none is valid.
 */
export function androidCertFingerprints(env: Env = process.env): string[] {
  const raw = env.ANDROID_APP_CERT_SHA256;
  if (!raw?.trim()) return [];
  const entries = raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
  const valid = entries.map((entry) => entry.toUpperCase()).filter((entry) => FINGERPRINT_PATTERN.test(entry));
  const skipped = entries.length - valid.length;
  if (skipped > 0) {
    reportOnce(
      `ANDROID_APP_CERT_SHA256 has ${skipped} ${skipped === 1 ? "entry" : "entries"} that ${skipped === 1 ? "isn't" : "aren't"} ` +
        "a SHA-256 fingerprint (32 hex pairs joined by colons); left out of assetlinks.json.",
    );
  }
  return [...new Set(valid)];
}

/** The apple-app-site-association document for a Team ID. */
export function appleAppSiteAssociation(teamId: string) {
  return {
    applinks: {
      details: [{ appIDs: [`${teamId}.${STORE_APP_ID}`], components: APPLE_COMPONENTS }],
    },
  };
}

/** The assetlinks.json document for the store package and its signing certificates. */
export function assetLinks(fingerprints: readonly string[]) {
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: { namespace: "android_app", package_name: STORE_APP_ID, sha256_cert_fingerprints: [...fingerprints] },
    },
  ];
}

const notFound = () => errorJson(404, { error: "Not found." }, { "x-content-type-options": "nosniff" });

/** The file, served as plain application/json (no charset: Apple's own examples use the bare type), shareable for an hour. */
function jsonFile(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "cache-control": APP_LINKS_CACHE_CONTROL,
      "x-content-type-options": "nosniff",
    },
  });
}

/** The route export (app/.well-known/apple-app-site-association/route.ts). */
export async function appleAppSiteAssociationRoute(): Promise<Response> {
  const teamId = appleTeamId();
  return teamId ? jsonFile(appleAppSiteAssociation(teamId)) : notFound();
}

/** The route export (app/.well-known/assetlinks.json/route.ts). */
export async function assetLinksRoute(): Promise<Response> {
  const fingerprints = androidCertFingerprints();
  return fingerprints.length > 0 ? jsonFile(assetLinks(fingerprints)) : notFound();
}
