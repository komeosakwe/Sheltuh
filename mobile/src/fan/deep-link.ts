import { isEventSlug } from "~/api/events";
import { parseTrackingRef } from "~/shared";

/**
 * Every link that opens the app goes through here (src/app/+native-intent.tsx): an allowlist, so only an event page
 * or an organiser's page is ever reached from outside, never the door, sign-in, the fan's account/ screens or anything
 * else (docs/architecture.md, "App links"). Pure, no React, and it never throws.
 *
 * Accepted sources: `https://sheltuh.com.au` exactly (no port, user, other host or case), the app's own scheme (the
 * store's or the development build's, app.config.ts APP_ID and DEV_APP_ID), and a bare path. Accepted paths:
 * - `/events/{slug}` (a well-formed slug, lower case), keeping only a well-formed `ref` (a tracking link: on Android
 *   it opens the app, and the event page passes it on to checkout so the web still credits the sale);
 * - `/events/{slug}/seats` → `/seats/{slug}`, the app's seat picker (keeping a well-formed `ref` too);
 * - `/events/{slug}/…` (calendar.ics, story-card: Android can't leave them on the web) → `/events/{slug}`;
 * - `/organisers/{uuid}`.
 * Anything else goes to Scene (`/`).
 */

/** The site whose links open the app (app.config.ts APP_LINK_HOST). */
export const SITE_ORIGIN = "https://sheltuh.com.au";

/** The app's own URL schemes: app.config.ts APP_ID and DEV_APP_ID (__tests__/native-intent.test.ts pins the match). */
export const APP_SCHEMES = ["au.com.sheltuh.app", "au.com.sheltuh.app.dev"] as const;

/** Where an incoming link lands in the app, and a sheltuh.com.au page to open in the in-app browser, if any. */
export type DeepLinkTarget = { path: string; openInBrowser: string | null };

const HOME: DeepLinkTarget = { path: "/", openInBrowser: null };

/** Longer than any link the site makes: anything longer isn't one. */
const MAX_LENGTH = 2048;

/** Printable ASCII with no space: a link is percent-encoded, so anything else isn't one of ours. */
const LINK_CHARACTERS = /^[\x21-\x7E]*$/;

/** An organiser's id as the API makes them: a lower-case uuid. */
const ORGANISER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A path segment after an event's slug: plain characters only, never `.`/`..`, an encoded slash or a backslash. */
const SUBPATH_SEGMENT = /^[A-Za-z0-9_~-][A-Za-z0-9._~-]*$/;

/**
 * The paths the app's Android intent filters take (app.config.ts INTENT_FILTERS: `/events/` as a prefix, and
 * `pathPattern`'s `.` being any character). Never opened in the browser: on Android it could hand them straight back.
 */
const CAPTURED_BY_APP = /^\/events\/|^\/organisers\/.{8}-.{4}-.{4}-.{4}-.{12}$/;

type Parsed = { source: "site" | "app"; path: string; query: string };

/** Splits `rest` (what follows the origin) into its path and query, dropping any fragment. */
function splitRest(rest: string): { path: string; query: string } {
  const hashAt = rest.indexOf("#");
  const beforeHash = hashAt === -1 ? rest : rest.slice(0, hashAt);
  const queryAt = beforeHash.indexOf("?");
  return queryAt === -1
    ? { path: beforeHash, query: "" }
    : { path: beforeHash.slice(0, queryAt), query: beforeHash.slice(queryAt + 1) };
}

/** The link's source, path (always starting with `/`) and query; null when it isn't from an accepted source. */
function parse(input: string): Parsed | null {
  // A bare path (what expo-router passes when there's no URL), never `//host` (a protocol-relative URL).
  if (input.startsWith("/")) return input.startsWith("//") ? null : { source: "app", ...splitRest(input) };
  if (input.startsWith(SITE_ORIGIN)) {
    const rest = input.slice(SITE_ORIGIN.length);
    // The host must end here: not `sheltuh.com.au.evil.example`, `sheltuh.com.au:443` or `sheltuh.com.au@evil`.
    if (rest !== "" && !/^[/?#]/.test(rest)) return null;
    const { path, query } = splitRest(rest);
    return { source: "site", path: path === "" ? "/" : path, query };
  }
  for (const scheme of APP_SCHEMES) {
    const prefix = `${scheme}://`;
    if (!input.startsWith(prefix)) continue;
    // `au.com.sheltuh.app://events/x` and `au.com.sheltuh.app:///events/x` both mean /events/x (as expo-router
    // reads them: the "host" is the path's first segment).
    const { path, query } = splitRest(input.slice(prefix.length));
    return { source: "app", path: path.startsWith("/") ? path : `/${path}`, query };
  }
  return null;
}

/** The one well-formed `ref` in a query string, or null (none, malformed, or more than one). */
function trackingRef(query: string): string | null {
  const refs = query
    .split("&")
    .filter((pair) => pair.startsWith("ref="))
    .map((pair) => pair.slice("ref=".length));
  return refs.length === 1 ? parseTrackingRef(refs[0]) : null;
}

/** The in-app path for an accepted link's path and query, or null when it isn't one the app opens. */
function appPath(path: string, query: string): string | null {
  const segments = path.split("/").slice(1);
  // One trailing slash is fine (`/events/x/`); an empty segment anywhere else isn't.
  if (segments.length > 1 && segments[segments.length - 1] === "") segments.pop();
  const [section, id, ...rest] = segments;
  if (section === "events" && isEventSlug(id) && rest.every((segment) => SUBPATH_SEGMENT.test(segment))) {
    const ref = trackingRef(query);
    const base = rest.length === 1 && rest[0] === "seats" ? `/seats/${id}` : `/events/${id}`;
    return ref ? `${base}?ref=${ref}` : base;
  }
  if (section === "organisers" && rest.length === 0 && typeof id === "string" && ORGANISER_ID.test(id)) {
    return `/organisers/${id}`;
  }
  return null;
}

/**
 * Where `input` (a URL or a path, as the system hands it over) lands: an accepted link's screen, otherwise Scene.
 * A sheltuh.com.au page the app doesn't show (it shouldn't reach the app, but an app can still send it) also opens in
 * the in-app browser, as it is, unless the app's own link filters take that path. Never another site.
 */
export function resolveDeepLink(input: unknown): DeepLinkTarget {
  try {
    if (typeof input !== "string" || input.length > MAX_LENGTH || !LINK_CHARACTERS.test(input)) return HOME;
    const parsed = parse(input);
    if (!parsed) return HOME;
    const path = appPath(parsed.path, parsed.query);
    if (path) return { path, openInBrowser: null };
    // Android matches its filters against the decoded path, so an encoded path (`/%65vents/x`) may be one it handed
    // over: never opened in the browser.
    if (parsed.source === "site" && parsed.path !== "/" && !parsed.path.includes("%") && !CAPTURED_BY_APP.test(parsed.path)) {
      return { path: "/", openInBrowser: input };
    }
    return HOME;
  } catch {
    return HOME;
  }
}
