import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  contentSecurityPolicy,
  cspAreaFor,
  cspHeaderName,
  CSP_ENFORCED_HEADER,
  CSP_REPORT_ONLY_HEADER,
  MAP_TILE_ORIGINS,
  PAYMENT_PATH,
  SIGNED_IN_AREAS,
  SIGNED_IN_PAGES,
  VIDEO_FRAME_ORIGINS,
  VIDEO_IMAGE_ORIGINS,
  type CspOptions,
} from "@/lib/csp";
import { featuredVideoEmbedUrl, featuredVideoThumbnailUrl } from "@/lib/api/featured-video";
import { TURNSTILE_ORIGIN, TURNSTILE_SCRIPT_URL } from "@/lib/auth/turnstile";
import { ESRI_STYLE, mapTileStyle } from "@/lib/map-tiles";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import { config, proxy } from "../proxy";

/**
 * proxy.ts and lib/csp.ts: the site's Content Security Policy, enforced on the
 * signed-in areas (Report-Only with CSP_ENFORCE=off) and Report-Only on the
 * payment page. The final response headers in a browser, beside
 * next.config.ts's site-wide ones, are checked in e2e/signed-in-csp.spec.ts
 * and e2e/checkout-csp.spec.ts.
 */

const THEME_HASH = `'sha256-${createHash("sha256").update(THEME_INIT_SCRIPT).digest("base64")}'`;
const NONCE = "bm9uY2U=";
const PROD: CspOptions = { nonce: NONCE, themeScriptHash: THEME_HASH, isDev: false, secure: true };

afterEach(() => {
  vi.unstubAllEnvs();
});

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name, ...values] = part.trim().split(/\s+/);
      return [name, values];
    }),
  );
}

const PAY_URL = "https://sheltuh.com.au/checkout/pay?order=ord_1";
const DASHBOARD_URL = "https://sheltuh.com.au/dashboard";

function run(url = PAY_URL, headers: Record<string, string> = {}) {
  const response = proxy(new NextRequest(url, { headers }));
  const enforced = response.headers.get("content-security-policy");
  const reportOnly = response.headers.get("content-security-policy-report-only");
  const policy = enforced ?? reportOnly ?? "";
  // What Next passes on to the page as request headers (NextResponse.next({ request: { headers } })).
  const forwarded = (name: string) => response.headers.get(`x-middleware-request-${name}`);
  const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
  return { response, policy, enforced, reportOnly, forwarded, overridden };
}

/** Every page under the signed-in areas the app has a route for, one or more per area. */
const SIGNED_IN_PATHS = [
  "/admin",
  "/admin/events",
  "/admin/events/e1/edit",
  "/admin/emails/send",
  "/admin/sales/connected?code=abc",
  "/dashboard",
  "/dashboard/new",
  "/dashboard/e1",
  "/dashboard/e1/check-in",
  "/dashboard/e1/seat-map",
  "/dashboard/events/e1/orders",
  "/dashboard/settings",
  "/dashboard/payouts",
  "/account",
  "/profile",
  "/messages",
  "/messages/c1",
  "/messages/blocked",
];

/** Pages that get no policy from proxy.ts (yet): the public site, the sign-in pages, the rest of checkout. */
const OTHER_PATHS = [
  "/",
  "/events/neon-static",
  "/map",
  "/login",
  "/signup",
  "/tickets",
  "/saved",
  "/members/p1",
  "/organisers/o1",
  "/checkout/success?session_id=ord_1",
  "/checkout/confirm",
  "/checkout/pay/extra",
  "/api/orders/by-session/x/payment",
  "/api/admin/summary",
  // Nothing is beneath these two pages: an address there is the prerendered not-found page, which has no nonce.
  "/account/anything",
  "/profile/anything",
  // A longer name that only starts the same isn't in the area.
  "/administrator",
  "/dashboards",
  "/accounts",
  "/profiles",
  "/messages-archive",
];

describe("proxy.ts matcher", () => {
  it.each(["/checkout/pay", "/checkout/pay?order=ord_1", ...SIGNED_IN_PATHS])("runs on %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);
  });

  it.each(OTHER_PATHS)("doesn't run on %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
  });

  it("agrees with lib/csp.ts about which area a path is in (the matcher has to be written out)", () => {
    for (const url of [...SIGNED_IN_PATHS, ...OTHER_PATHS, "/checkout/pay"]) {
      const { pathname } = new URL(url, "https://sheltuh.com.au");
      expect(cspAreaFor(pathname) !== null, url).toBe(unstable_doesMiddlewareMatch({ config, url }));
    }
    for (const area of SIGNED_IN_AREAS) {
      expect(cspAreaFor(area)).toBe("signed-in");
      expect(cspAreaFor(`${area}/anything/beneath`)).toBe("signed-in");
      expect(unstable_doesMiddlewareMatch({ config, url: `${area}/anything/beneath` })).toBe(true);
    }
    for (const page of SIGNED_IN_PAGES) {
      expect(cspAreaFor(page)).toBe("signed-in");
      expect(cspAreaFor(`${page}/anything`)).toBeNull();
      expect(unstable_doesMiddlewareMatch({ config, url: page })).toBe(true);
    }
    expect(cspAreaFor(PAYMENT_PATH)).toBe("payment");
  });

  it("doesn't run on a link's prefetch of a signed-in page: only the page itself carries a policy", () => {
    for (const url of ["/dashboard", "/admin/events", "/messages/c1"]) {
      expect(unstable_doesMiddlewareMatch({ config, url, headers: { "next-router-prefetch": "1" } })).toBe(false);
      expect(unstable_doesMiddlewareMatch({ config, url, headers: { purpose: "prefetch" } })).toBe(false);
      expect(unstable_doesMiddlewareMatch({ config, url, headers: { rsc: "1" } })).toBe(true);
    }
  });

  it("leaves a path outside both areas alone, should the matcher ever send one", () => {
    const { response, policy } = run("https://sheltuh.com.au/events/neon-static");
    expect(policy).toBe("");
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

/**
 * A page that gets the policy must be rendered for the request: Next puts the nonce on its scripts while
 * rendering, so a prerendered page's scripts would all be refused. Each page file under app/ whose address
 * is in a signed-in area: it, or a layout above it, says `dynamic = "force-dynamic"`.
 */
describe("every page that gets the enforced policy renders per request", () => {
  const APP = path.join(process.cwd(), "app");
  const PER_REQUEST = /^export const dynamic = "force-dynamic";$/m;

  function pageFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return pageFiles(full);
      return entry.name === "page.tsx" ? [full] : [];
    });
  }

  /** The address of a page file, a sample value for each dynamic segment: app/(account)/messages/[conversationId]/page.tsx -> /messages/x. */
  function addressOf(file: string): string {
    const segments = path
      .relative(APP, path.dirname(file))
      .split(path.sep)
      .filter((segment) => segment && !/^\(.*\)$/.test(segment))
      .map((segment) => (segment.startsWith("[") ? "x" : segment));
    return `/${segments.join("/")}`;
  }

  function rendersPerRequest(file: string): boolean {
    if (PER_REQUEST.test(readFileSync(file, "utf8"))) return true;
    for (let dir = path.dirname(file); dir.startsWith(APP); dir = path.dirname(dir)) {
      const layout = path.join(dir, "layout.tsx");
      if (existsSync(layout) && PER_REQUEST.test(readFileSync(layout, "utf8"))) return true;
    }
    return false;
  }

  const covered = pageFiles(APP).filter((file) => cspAreaFor(addressOf(file)) === "signed-in");

  it("finds the signed-in areas' pages", () => {
    const addresses = covered.map(addressOf);
    for (const address of ["/admin", "/dashboard", "/dashboard/x/check-in", "/messages", "/messages/x", "/account", "/profile"]) {
      expect(addresses).toContain(address);
    }
    expect(covered.length).toBeGreaterThan(30);
  });

  it.each(covered.map((file) => [path.relative(process.cwd(), file)]))("%s", (file) => {
    expect(rendersPerRequest(path.join(process.cwd(), file))).toBe(true);
  });

  it("a page outside them is left as it was (the home page stays prerendered)", () => {
    expect(rendersPerRequest(path.join(APP, "page.tsx"))).toBe(false);
    expect(rendersPerRequest(path.join(APP, "(account)", "tickets", "(list)", "page.tsx"))).toBe(false);
  });

  it.each(SIGNED_IN_AREAS.map((area) => [area]))(
    "%s: an address with no page of its own is the not-found page rendered per request (a catch-all outside the area's layout)",
    (area) => {
      const catchAll = path.join(APP, "(not-found)", area.slice(1), "[...missing]", "page.tsx");
      expect(covered).toContain(catchAll);
      const source = readFileSync(catchAll, "utf8");
      expect(source).toMatch(/import \{ notFound \} from "next\/navigation";/);
      expect(source).toMatch(/^\s+notFound\(\);$/m);
      expect(PER_REQUEST.test(source)).toBe(true);
    },
  );
});

describe("the header the policy goes out in", () => {
  it("the signed-in areas: enforced, unless CSP_ENFORCE is off", () => {
    expect(cspHeaderName("signed-in", undefined)).toBe(CSP_ENFORCED_HEADER);
    expect(cspHeaderName("signed-in", "")).toBe(CSP_ENFORCED_HEADER);
    expect(cspHeaderName("signed-in", "on")).toBe(CSP_ENFORCED_HEADER);
    // Only `off` switches it: a typo never turns the policy off.
    expect(cspHeaderName("signed-in", "no")).toBe(CSP_ENFORCED_HEADER);
    expect(cspHeaderName("signed-in", "off")).toBe(CSP_REPORT_ONLY_HEADER);
    expect(cspHeaderName("signed-in", " OFF ")).toBe(CSP_REPORT_ONLY_HEADER);
    expect(CSP_ENFORCED_HEADER).toBe("Content-Security-Policy");
    expect(CSP_REPORT_ONLY_HEADER).toBe("Content-Security-Policy-Report-Only");
  });

  it("the payment page: Report-Only whatever CSP_ENFORCE says", () => {
    for (const setting of [undefined, "", "on", "off"]) expect(cspHeaderName("payment", setting)).toBe(CSP_REPORT_ONLY_HEADER);
  });
});

describe("proxy.ts: the signed-in areas' policy", () => {
  it.each(SIGNED_IN_PATHS)("%s: enforced, with a nonce, and passed to the page", (path) => {
    const { response, enforced, reportOnly, forwarded } = run(`https://sheltuh.com.au${path}`);
    expect(reportOnly).toBeNull();
    const nonce = forwarded("x-nonce");
    expect(nonce).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(directives(enforced ?? "").get("script-src")).toContain(`'nonce-${nonce}'`);
    // Next reads the nonce from the policy in the request headers.
    expect(forwarded("content-security-policy")).toBe(enforced);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("is the same policy as the payment page's, only enforced", () => {
    const strip = (policy: string) => policy.replace(/'nonce-[^']+'/, "'nonce-…'");
    expect(strip(run(DASHBOARD_URL).policy)).toBe(strip(run(PAY_URL).policy));
  });

  it("CSP_ENFORCE=off: the same policy, Report-Only (nothing blocked), the nonce still passed to the page", () => {
    vi.stubEnv("CSP_ENFORCE", "off");
    const { enforced, reportOnly, forwarded } = run(DASHBOARD_URL);
    // next.config.ts's own Content-Security-Policy (frame-ancestors) is left to it.
    expect(enforced).toBeNull();
    expect(directives(reportOnly ?? "").get("script-src")).toContain(`'nonce-${forwarded("x-nonce")}'`);
    expect(forwarded("content-security-policy-report-only")).toBe(reportOnly);
    expect(forwarded("content-security-policy")).toBeNull();
  });

  it("never lets a policy the client sent reach the page (Next would take its nonce first)", () => {
    vi.stubEnv("CSP_ENFORCE", "off");
    const sent = { "content-security-policy": "script-src 'nonce-attacker'", "content-security-policy-report-only": "script-src 'nonce-attacker'" };
    const off = run(DASHBOARD_URL, sent);
    expect(off.overridden).not.toContain("content-security-policy");
    expect(off.forwarded("content-security-policy")).toBeNull();
    expect(off.forwarded("content-security-policy-report-only")).toBe(off.reportOnly);
    vi.stubEnv("CSP_ENFORCE", "");
    const on = run(DASHBOARD_URL, sent);
    expect(on.overridden).not.toContain("content-security-policy-report-only");
    expect(on.forwarded("content-security-policy-report-only")).toBeNull();
    expect(on.forwarded("content-security-policy")).toBe(on.enforced);
    expect(on.enforced).not.toContain("attacker");
  });

  it("upgrades http requests only for a page that came over https (a local `next start` is plain http)", () => {
    expect(directives(run(DASHBOARD_URL).policy).has("upgrade-insecure-requests")).toBe(true);
    expect(directives(run("http://127.0.0.1:3000/dashboard").policy).has("upgrade-insecure-requests")).toBe(false);
  });
});

describe("proxy.ts: the payment page's policy", () => {
  it("is Report-Only for now: nothing enforced, nothing else changed", () => {
    const { response, enforced, reportOnly } = run();
    expect(reportOnly).not.toBeNull();
    // next.config.ts's own Content-Security-Policy (frame-ancestors) is left to it.
    expect(enforced).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("a fresh nonce per request, in the policy and passed to the page (where Next puts it on its scripts)", () => {
    const first = run();
    const second = run();
    const nonce = first.forwarded("x-nonce");
    expect(nonce).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(second.forwarded("x-nonce")).not.toBe(nonce);
    expect(directives(first.policy).get("script-src")).toContain(`'nonce-${nonce}'`);
    // Next reads the nonce from the policy in the request headers.
    expect(first.forwarded("content-security-policy-report-only")).toBe(first.policy);
  });

  it("never lets a policy the client sent reach the page (Next would take its nonce first)", () => {
    const { overridden, forwarded } = run(undefined, { "content-security-policy": "script-src 'nonce-attacker'" });
    expect(overridden).not.toContain("content-security-policy");
    expect(forwarded("content-security-policy")).toBeNull();
  });

  it("allows the layout's theme script by its hash, computed from the very constant it inlines", () => {
    expect(directives(run().policy).get("script-src")).toContain(THEME_HASH);
    expect(directives(run(DASHBOARD_URL).policy).get("script-src")).toContain(THEME_HASH);
  });
});

describe("lib/csp.ts: the policy", () => {
  it("has every directive the site needs, and no more", () => {
    const policy = contentSecurityPolicy({
      ...PROD,
      supabaseUrl: "https://abcd.supabase.co/",
      sentryDsn: "https://abc123@o4500.ingest.us.sentry.io/4501",
      siteUrl: "https://sheltuh.com.au",
    });
    expect(policy).toBe(
      [
        "default-src 'self'",
        `script-src 'self' 'nonce-${NONCE}' 'strict-dynamic' ${THEME_HASH} 'wasm-unsafe-eval' https://js.stripe.com https://*.js.stripe.com https://challenges.cloudflare.com`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob: https://server.arcgisonline.com https://api.mapbox.com https://i.ytimg.com https://*.stripe.com https://sheltuh.com.au",
        "font-src 'self' https://sheltuh.com.au",
        "connect-src 'self' https://abcd.supabase.co https://o4500.ingest.us.sentry.io https://api.stripe.com https://checkout.stripe.com",
        "media-src 'self' blob: https://abcd.supabase.co",
        // Cloudflare Turnstile too: the policy outlives a client-side navigation to /login (lib/csp.ts).
        "frame-src https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://checkout.stripe.com https://challenges.cloudflare.com https://www.youtube-nocookie.com https://player.vimeo.com",
        "worker-src 'self'",
        "manifest-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "upgrade-insecure-requests",
      ].join("; "),
    );
  });

  it("with nothing configured (the demo): this origin, Stripe, Turnstile, the maps and the video players only", () => {
    const map = directives(contentSecurityPolicy(PROD));
    expect(map.get("connect-src")).toEqual(["'self'", "https://api.stripe.com", "https://checkout.stripe.com"]);
    expect(map.get("media-src")).toEqual(["'self'", "blob:"]);
    expect(map.get("font-src")).toEqual(["'self'"]);
    expect(map.get("img-src")).toEqual([
      "'self'",
      "data:",
      "blob:",
      "https://server.arcgisonline.com",
      "https://api.mapbox.com",
      "https://i.ytimg.com",
      "https://*.stripe.com",
    ]);
  });

  it("scripts: this request's nonce and what it loads, the theme script's hash, WebAssembly; never inline or eval", () => {
    const scripts = directives(contentSecurityPolicy(PROD)).get("script-src") ?? [];
    expect(scripts).toContain(`'nonce-${NONCE}'`);
    expect(scripts).toContain("'strict-dynamic'");
    expect(scripts).toContain(THEME_HASH);
    // The door scanner's QR reader (lib/check-in/detector.ts) is WebAssembly.
    expect(scripts).toContain("'wasm-unsafe-eval'");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
    expect(scripts.filter((source) => source.startsWith("'nonce-"))).toEqual([`'nonce-${NONCE}'`]);
    // A different nonce, a different policy.
    expect(contentSecurityPolicy({ ...PROD, nonce: "b3RoZXI=" })).toContain("'nonce-b3RoZXI='");
    expect(contentSecurityPolicy({ ...PROD, nonce: "b3RoZXI=" })).not.toContain(NONCE);
  });

  it("no style nonce: one would switch 'unsafe-inline' off, and React writes `style` attributes into the HTML", () => {
    expect(directives(contentSecurityPolicy(PROD)).get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
  });

  it("in dev: eval for React's dev tools and a websocket for HMR; no upgrade of http://127.0.0.1", () => {
    const map = directives(contentSecurityPolicy({ ...PROD, isDev: true }));
    expect(map.get("script-src")).toContain("'unsafe-eval'");
    expect(map.get("connect-src")).toContain("ws:");
    expect(map.has("upgrade-insecure-requests")).toBe(false);
    // Dev over http, as `next dev` serves it.
    expect(directives(contentSecurityPolicy({ ...PROD, isDev: true, secure: false })).has("upgrade-insecure-requests")).toBe(false);
  });

  it("in production: no eval, no websocket", () => {
    const map = directives(contentSecurityPolicy(PROD));
    expect(map.get("script-src")).not.toContain("'unsafe-eval'");
    expect(map.get("connect-src")).not.toContain("ws:");
    expect(map.has("upgrade-insecure-requests")).toBe(true);
    expect(directives(contentSecurityPolicy({ ...PROD, secure: false })).has("upgrade-insecure-requests")).toBe(false);
  });

  it.each([undefined, "", "not a url", "javascript:alert(1)"])("leaves out a Supabase URL that's unset or invalid (%s)", (url) => {
    const map = directives(contentSecurityPolicy({ ...PROD, supabaseUrl: url }));
    expect(map.get("connect-src")).toEqual(["'self'", "https://api.stripe.com", "https://checkout.stripe.com"]);
    expect(map.get("media-src")).toEqual(["'self'", "blob:"]);
  });

  it("takes the Supabase origin from NEXT_PUBLIC_SUPABASE_URL: auth calls and a clip's upload (connect), a clip's playback (media)", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://wxyz.supabase.co");
    for (const url of [PAY_URL, DASHBOARD_URL]) {
      const map = directives(run(url).policy);
      expect(map.get("connect-src")).toContain("https://wxyz.supabase.co");
      expect(map.get("media-src")).toContain("https://wxyz.supabase.co");
    }
  });

  it("lets browser error reports reach Sentry: the DSN's origin, without its key", () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://abc123@o4500.ingest.us.sentry.io/4501");
    for (const url of [PAY_URL, DASHBOARD_URL]) {
      const connect = directives(run(url).policy).get("connect-src");
      expect(connect).toContain("https://o4500.ingest.us.sentry.io");
      expect(connect?.join(" ")).not.toContain("abc123");
    }
  });

  it("without a Sentry DSN, no Sentry origin", () => {
    const map = directives(contentSecurityPolicy({ ...PROD, sentryDsn: "" }));
    expect(map.get("connect-src")).toEqual(["'self'", "https://api.stripe.com", "https://checkout.stripe.com"]);
  });

  it("the admin's email preview: images and fonts at the site's public address (NEXT_PUBLIC_SITE_URL), where it isn't this origin", () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://sheltuh.com.au/");
    const map = directives(run("https://preview-abc.vercel.app/admin/emails/send").policy);
    expect(map.get("img-src")).toContain("https://sheltuh.com.au");
    expect(map.get("font-src")).toContain("https://sheltuh.com.au");
    // Nothing but images and fonts.
    expect(map.get("script-src")).not.toContain("https://sheltuh.com.au");
    expect(map.get("connect-src")).not.toContain("https://sheltuh.com.au");
  });

  it("the map's tiles: the hosts lib/map-tiles.ts uses, with and without a Mapbox token", () => {
    const images = directives(contentSecurityPolicy(PROD)).get("img-src") ?? [];
    const layers = [...ESRI_STYLE.layers, ...mapTileStyle("pk.e2e-placeholder").layers];
    expect(layers.length).toBeGreaterThan(ESRI_STYLE.layers.length);
    for (const layer of layers) expect(images).toContain(new URL(layer.url).origin);
    expect(MAP_TILE_ORIGINS).toEqual(["https://server.arcgisonline.com", "https://api.mapbox.com"]);
  });

  it("an organiser's featured video: the players lib/api/featured-video.ts embeds, and YouTube's still", () => {
    const map = directives(contentSecurityPolicy(PROD));
    for (const video of [
      { provider: "youtube", id: "dQw4w9WgXcQ" },
      { provider: "vimeo", id: "123456789" },
    ] as const) {
      expect(map.get("frame-src")).toContain(new URL(featuredVideoEmbedUrl(video)).origin);
      const still = featuredVideoThumbnailUrl(video);
      if (still) expect(map.get("img-src")).toContain(new URL(still).origin);
    }
    expect(VIDEO_FRAME_ORIGINS).toEqual(["https://www.youtube-nocookie.com", "https://player.vimeo.com"]);
    expect(VIDEO_IMAGE_ORIGINS).toEqual(["https://i.ytimg.com"]);
  });

  it("Cloudflare Turnstile's script and frame (the sign-in forms, an expired session's sign-in box)", () => {
    const map = directives(contentSecurityPolicy(PROD));
    expect(new URL(TURNSTILE_SCRIPT_URL).origin).toBe(TURNSTILE_ORIGIN);
    expect(map.get("script-src")).toContain(TURNSTILE_ORIGIN);
    expect(map.get("frame-src")).toContain(TURNSTILE_ORIGIN);
  });

  it("nothing may frame the site, and no plugin, <base> or form to another site", () => {
    const map = directives(contentSecurityPolicy(PROD));
    expect(map.get("frame-ancestors")).toEqual(["'none'"]);
    expect(map.get("object-src")).toEqual(["'none'"]);
    expect(map.get("base-uri")).toEqual(["'none'"]);
    expect(map.get("form-action")).toEqual(["'self'"]);
    expect(map.get("default-src")).toEqual(["'self'"]);
  });
});

describe("proxy.ts: the usage analytics proxy (/ingest)", () => {
  const INGEST = "https://sheltuh.com.au/ingest/e/?ip=0&ver=1.447.3";
  const keyed = () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_abc123");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://eu.i.posthog.com");
  };
  const post = (url: string, headers: Record<string, string> = {}) =>
    proxy(new NextRequest(url, { method: "POST", headers, body: "{}" }));

  it("runs on /ingest and everything beneath it", () => {
    for (const url of ["/ingest/e/", "/ingest/batch/", "/ingest/static/array.js", "/ingest"]) {
      expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);
    }
    expect(unstable_doesMiddlewareMatch({ config, url: "/ingestion" })).toBe(false);
  });

  it("has nothing to relay to without NEXT_PUBLIC_POSTHOG_KEY: 404", () => {
    const response = post(INGEST);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("relays an event to the PostHog host with its query, and removes cookies, Referer and Origin on the way", () => {
    keyed();
    const response = post(INGEST, {
      cookie: "sb-access-token=secret",
      referer: "https://sheltuh.com.au/members/6f1c2b9e-1111-4222-8333-944455556666",
      origin: "https://sheltuh.com.au",
      authorization: "Bearer secret",
      "content-type": "text/plain",
      "user-agent": "Mozilla/5.0 Chrome/120",
    });
    expect(response.headers.get("x-middleware-rewrite")).toBe("https://eu.i.posthog.com/e/?ip=0&ver=1.447.3");
    const overridden = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
    for (const name of ["cookie", "referer", "origin", "authorization"]) {
      expect(overridden).not.toContain(name);
    }
    expect(overridden).toContain("user-agent");
    expect(overridden).toContain("content-type");
    expect(response.headers.get("x-middleware-request-cookie")).toBeNull();
    expect(response.headers.get("x-middleware-request-referer")).toBeNull();
  });

  it("answers with nosniff and a sandbox policy", () => {
    keyed();
    const response = post(INGEST);
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toBe("sandbox; default-src 'none'; frame-ancestors 'none'");
  });

  it("adds the trailing slash PostHog's endpoints end in", () => {
    keyed();
    expect(post("https://sheltuh.com.au/ingest/e").headers.get("x-middleware-rewrite")).toBe("https://eu.i.posthog.com/e/");
    expect(post("https://sheltuh.com.au/ingest/batch/").headers.get("x-middleware-rewrite")).toBe("https://eu.i.posthog.com/batch/");
  });

  it.each(["/ingest/static/array.js", "/ingest/array/phc_abc123/config.js", "/ingest/flags/", "/ingest/api/projects/", "/ingest/s/", "/ingest"])(
    "refuses %s: not an endpoint the browser needs",
    (path) => {
      keyed();
      const response = post(`https://sheltuh.com.au${path}`);
      expect(response.status).toBe(404);
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    },
  );

  it("refuses anything but POST", () => {
    keyed();
    for (const method of ["GET", "PUT", "DELETE"]) {
      const response = proxy(new NextRequest(INGEST, { method }));
      expect(response.status).toBe(405);
      expect(response.headers.get("x-middleware-rewrite")).toBeNull();
    }
  });
});
