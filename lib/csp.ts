import { featuredVideoEmbedUrl, featuredVideoThumbnailUrl } from "@/lib/api/featured-video";
import { TURNSTILE_ORIGIN } from "@/lib/auth/turnstile";
import { ESRI_STYLE, MAPBOX_STREETS_STYLE, mapboxTileUrl } from "@/lib/map-tiles";

/**
 * The site's Content Security Policy (docs/architecture.md, "Content
 * Security Policy"; the other site-wide headers are lib/security-headers.ts).
 * One policy, built here and sent by proxy.ts with a fresh nonce per request:
 *
 *   - enforced on the signed-in areas (SIGNED_IN_AREAS, SIGNED_IN_PAGES:
 *     /admin, /dashboard, /messages, /account and /profile), unless
 *     CSP_ENFORCE=off, which sends it as Content-Security-Policy-Report-Only
 *     instead (cspHeaderName);
 *   - Report-Only on the payment page, /checkout/pay, as before;
 *   - not at all on other pages yet (they keep next.config.ts's site-wide
 *     `frame-ancestors 'none'`).
 *
 * A policy stays with the document it came with, so it still applies after a
 * client-side navigation to any other page of the site. So it is one policy
 * for the whole site, not one per area: it names everything any page loads
 * (the map's tiles, an organiser's featured video, Stripe's form, Cloudflare
 * Turnstile on the sign-in forms), each taken from the module that uses it,
 * so a host that changes there changes here.
 *
 * Scripts need this request's nonce (Next puts it on its own scripts while
 * rendering, which is why those pages render per request) or the theme
 * script's hash. A script added by one of those is trusted in turn
 * ('strict-dynamic': Stripe.js, Turnstile, the build's own chunks); the
 * 'self' and host sources are for browsers without 'strict-dynamic'.
 */

export const CSP_ENFORCED_HEADER = "Content-Security-Policy";
export const CSP_REPORT_ONLY_HEADER = "Content-Security-Policy-Report-Only";

/** Where proxy.ts sends the policy: the signed-in areas, and the payment page. */
export type CspArea = "signed-in" | "payment";

/**
 * The signed-in areas: each path and everything beneath it. Each has a layout
 * that renders its pages per request, and a catch-all page for an address
 * with no page of its own (app/(not-found)/…/[...missing]), so the not-found
 * page is rendered per request there too: a prerendered page carries no
 * nonce, and its scripts would be refused. proxy.ts's matcher lists the same paths (a matcher has to
 * be written out), and tests/proxy.test.ts checks the two agree, and that
 * every page under them renders per request.
 */
export const SIGNED_IN_AREAS = ["/admin", "/dashboard", "/messages"] as const;

/** The signed-in pages with nothing beneath them: the page only. */
export const SIGNED_IN_PAGES = ["/account", "/profile"] as const;

export const PAYMENT_PATH = "/checkout/pay";

/** Which area a path is in, or null for a page that gets no policy from proxy.ts. */
export function cspAreaFor(pathname: string): CspArea | null {
  if (pathname === PAYMENT_PATH) return "payment";
  if (SIGNED_IN_PAGES.some((page) => pathname === page)) return "signed-in";
  return SIGNED_IN_AREAS.some((area) => pathname === area || pathname.startsWith(`${area}/`)) ? "signed-in" : null;
}

/**
 * The header the policy goes out in. The signed-in areas: enforced, unless
 * `enforceSetting` (the CSP_ENFORCE environment variable) is `off`, which
 * makes it Report-Only (violations are logged in the browser console, nothing
 * is blocked) without a code change. The payment page: Report-Only until a
 * run against Stripe's sandbox shows no violations. Next reads the nonce from
 * either header.
 */
export function cspHeaderName(area: CspArea, enforceSetting: string | undefined): string {
  if (area === "payment") return CSP_REPORT_ONLY_HEADER;
  return enforceSetting?.trim().toLowerCase() === "off" ? CSP_REPORT_ONLY_HEADER : CSP_ENFORCED_HEADER;
}

export interface CspOptions {
  /** Fresh per request (base64). */
  nonce: string;
  /** The theme script's hash source, `'sha256-…'` (app/layout.tsx inlines THEME_INIT_SCRIPT). */
  themeScriptHash: string;
  /**
   * NEXT_PUBLIC_SUPABASE_URL: auth calls and an event clip's upload go to its origin, and a clip plays from it
   * (a signed Storage address). Unset (demo) or invalid: left out.
   */
  supabaseUrl?: string;
  /** `next dev`: React's dev tools need eval, and HMR a websocket. */
  isDev: boolean;
  /** NEXT_PUBLIC_SENTRY_DSN: browser error reports go to its origin. Unset or invalid: left out. */
  sentryDsn?: string;
  /**
   * NEXT_PUBLIC_SITE_URL: the admin's email preview shows the email as sent, whose images and fonts are at the
   * site's public address, which isn't this origin on a preview deployment. Unset or invalid: left out.
   */
  siteUrl?: string;
  /**
   * The event album's bucket on Cloudflare R2 (lib/album-storage-source.ts, from R2_ACCOUNT_ID and R2_BUCKET):
   * photos load from it (signed links) and the browser uploads to it (a signed PUT). A path source, so only that
   * bucket. Unset (no album storage): left out.
   */
  albumStorageSource?: string;
  /**
   * Whether the page itself came over https. Only then are its http requests upgraded: `next dev` and a local
   * `next start` serve plain http://127.0.0.1, which an enforced policy would otherwise upgrade.
   */
  secure: boolean;
}

function originOf(url: string | undefined): string | undefined {
  if (!url?.trim()) return undefined;
  try {
    const { origin, protocol } = new URL(url.trim());
    return protocol === "https:" || protocol === "http:" ? origin : undefined;
  } catch {
    return undefined;
  }
}

/** The album's bucket as a CSP source: an https R2 S3 host with a one-segment path ending in "/", else nothing. */
function albumSource(source: string | undefined): string | undefined {
  return source && /^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]\/$/.test(source)
    ? source
    : undefined;
}

const present = (origins: ReadonlyArray<string | undefined | null>): string[] => [
  ...new Set(origins.filter((origin): origin is string => !!origin)),
];

/** Stripe.js and the frames it opens (Stripe's own list for a page that loads Stripe.js). */
const STRIPE_SCRIPTS = ["https://js.stripe.com", "https://*.js.stripe.com"];

/** The basemap's tile hosts, both styles (lib/map-tiles.ts): Esri's canvas, and Mapbox Streets with a token. */
export const MAP_TILE_ORIGINS = present([
  ...ESRI_STYLE.layers.map((layer) => originOf(layer.url)),
  originOf(mapboxTileUrl(MAPBOX_STREETS_STYLE, "pk.placeholder")),
]);

/** An organiser's featured video (lib/api/featured-video.ts): the players' frames, and YouTube's still. */
const SAMPLE_VIDEOS = [
  { provider: "youtube", id: "00000000000" },
  { provider: "vimeo", id: "1" },
] as const;
export const VIDEO_FRAME_ORIGINS = present(SAMPLE_VIDEOS.map((video) => originOf(featuredVideoEmbedUrl(video))));
export const VIDEO_IMAGE_ORIGINS = present(
  SAMPLE_VIDEOS.map((video) => originOf(featuredVideoThumbnailUrl(video) ?? undefined)),
);

export function contentSecurityPolicy({
  nonce,
  themeScriptHash,
  supabaseUrl,
  isDev,
  sentryDsn,
  siteUrl,
  albumStorageSource,
  secure,
}: CspOptions): string {
  const supabase = originOf(supabaseUrl);
  const site = originOf(siteUrl);
  const album = albumSource(albumStorageSource);
  const directives: string[][] = [
    ["default-src", "'self'"],
    [
      "script-src",
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      themeScriptHash,
      // The door scanner's QR reader where the browser has none of its own (lib/check-in/detector.ts): WebAssembly
      // from this origin. It allows compiling WebAssembly only, never eval.
      "'wasm-unsafe-eval'",
      ...STRIPE_SCRIPTS,
      TURNSTILE_ORIGIN,
      ...(isDev ? ["'unsafe-eval'"] : []),
    ],
    // React writes an element's `style` into the page's HTML, and the maps and the emails' preview carry <style>.
    ["style-src", "'self'", "'unsafe-inline'"],
    // data: and blob: for a photo picked in a form before it's uploaded, a member's photo (fetched with their token)
    // and the QR codes.
    // The event album's photos: signed links to its bucket.
    [
      "img-src",
      ...present(["'self'", "data:", "blob:", ...MAP_TILE_ORIGINS, ...VIDEO_IMAGE_ORIGINS, "https://*.stripe.com", site, album]),
    ],
    ["font-src", ...present(["'self'", site])],
    [
      "connect-src",
      // The event album's uploads: a signed PUT to its bucket.
      ...present(["'self'", supabase, originOf(sentryDsn), "https://api.stripe.com", "https://checkout.stripe.com", album]),
      ...(isDev ? ["ws:"] : []),
    ],
    // An event's clip: this site's own address for it answers with a signed Storage one; blob: for a clip picked
    // in the editor before it's uploaded.
    ["media-src", ...present(["'self'", "blob:", supabase])],
    [
      "frame-src",
      ...present([...STRIPE_SCRIPTS, "https://hooks.stripe.com", "https://checkout.stripe.com", TURNSTILE_ORIGIN, ...VIDEO_FRAME_ORIGINS]),
    ],
    ["worker-src", "'self'"],
    ["manifest-src", "'self'"],
    ["object-src", "'none'"],
    ["base-uri", "'none'"],
    ["form-action", "'self'"],
    ["frame-ancestors", "'none'"],
  ];
  if (secure && !isDev) directives.push(["upgrade-insecure-requests"]);
  return directives.map((parts) => parts.join(" ")).join("; ");
}
