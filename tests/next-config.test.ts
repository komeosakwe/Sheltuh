import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD, PHASE_PRODUCTION_SERVER } from "next/constants";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS_POLICY, SECURITY_HEADERS } from "@/lib/security-headers";
import config, { assertOAuthLogos, assertStripePublishableKey, nextConfig, withErrorTracking } from "../next.config";

async function headersFor(source: string) {
  const rules = await nextConfig.headers?.();
  const rule = rules?.find((r) => r.source === source);
  expect(rule).toBeDefined();
  return Object.fromEntries((rule?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));
}

describe("next.config headers", () => {
  it("forbids framing on every path (X-Frame-Options DENY, CSP frame-ancestors 'none'), sends HSTS, no sniffing, a Referer and a device-feature policy, nothing else", async () => {
    const byKey = await headersFor("/:path*");
    expect(byKey).toEqual({
      "x-frame-options": "DENY",
      "content-security-policy": "frame-ancestors 'none'",
      "strict-transport-security": "max-age=63072000",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "permissions-policy": PERMISSIONS_POLICY,
    });
    // First, so a more specific rule's header of the same name (the /sw.js CSP) overrides it (the last match wins).
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules[0].source).toBe("/:path*");
  });

  it("lets a page use the camera (the door scanner) and the location (near me) on this origin only, and leaves payment to the browser's default (Stripe's wallets)", async () => {
    const features = new Map(
      PERMISSIONS_POLICY.split(",").map((part) => {
        const [name, allowlist] = part.trim().split("=");
        return [name, allowlist];
      }),
    );
    expect(features.get("camera")).toBe("(self)");
    expect(features.get("geolocation")).toBe("(self)");
    expect(features.get("microphone")).toBe("()");
    // Unlisted on purpose: the features the site uses or hands to an embedded frame keep the browser's default.
    for (const feature of ["payment", "screen-wake-lock", "web-share", "clipboard-write", "fullscreen", "autoplay", "encrypted-media", "picture-in-picture", "publickey-credentials-get"]) {
      expect(features.has(feature), feature).toBe(false);
    }
    // Every other feature named is switched off, and nothing is opened to every origin.
    for (const [name, allowlist] of features) {
      if (name !== "camera" && name !== "geolocation") expect(allowlist, name).toBe("()");
      expect(allowlist).not.toContain("*");
    }
    expect(SECURITY_HEADERS.map((h) => h.key)).toEqual(["X-Content-Type-Options", "Referrer-Policy", "Permissions-Policy"]);
  });

  it("keeps a page's own Referrer-Policy: every rule that sets one comes after the site-wide rule (the last match wins)", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const setters = rules.filter((r) => r.headers.some((h) => h.key.toLowerCase() === "referrer-policy")).map((r) => r.source);
    expect(setters[0]).toBe("/:path*");
    expect(setters).toContain("/checkout/:path*");
    expect(setters).toContain("/search");
    for (const source of setters.slice(1)) {
      const byKey = await headersFor(source);
      expect(["no-referrer", "strict-origin"], source).toContain(byKey["referrer-policy"]);
    }
  });

  it("serves /sw.js uncacheable, as JavaScript, with a locked-down CSP", async () => {
    const byKey = await headersFor("/sw.js");
    expect(byKey["content-type"]).toBe("application/javascript; charset=utf-8");
    expect(byKey["cache-control"]).toMatch(/no-cache/);
    expect(byKey["cache-control"]).toMatch(/must-revalidate/);
    expect(byKey["content-security-policy"]).toBe("default-src 'self'; script-src 'self'");
  });

  it("keeps checkout URLs (they carry the order id or a confirmation token) out of Referers and search indexes", async () => {
    const byKey = await headersFor("/checkout/:path*");
    expect(byKey["referrer-policy"]).toBe("no-referrer");
    expect(byKey["x-robots-tag"]).toMatch(/\bnoindex\b/);
  });

  it.each(["/waitlist/:path*", "/following/:path*", "/holder-messages/:path*", "/invite", "/organisers/join", "/tickets/accept", "/tickets/received/:path*"])(
    "keeps the emailed or shared link page %s (a token in its fragment) out of Referers and search indexes, like checkout",
    async (source) => {
      const byKey = await headersFor(source);
      expect(byKey).toEqual({ "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" });
    },
  );

  it("keeps the sales tracker's Gmail link (/admin/sales/connected?code=…, a one-time code) out of Referers and search indexes", async () => {
    expect(await headersFor("/admin/sales/connected")).toEqual({ "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" });
  });

  it("keeps the OAuth callback (/auth/callback?code=…, a one-time sign-in code) out of Referers and search indexes", async () => {
    expect(await headersFor("/auth/:path*")).toEqual({ "referrer-policy": "no-referrer", "x-robots-tag": "noindex, nofollow" });
  });

  it("sends only the origin as a Referer from /search, whose address can hold the visitor's suburb (near=)", async () => {
    expect(await headersFor("/search")).toEqual({ "referrer-policy": "strict-origin" });
  });

  it("caches the door scanner's versioned WASM decoder for a year, as immutable", async () => {
    const byKey = await headersFor("/vendor/zxing-wasm/:path*");
    expect(byKey["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(Object.keys(byKey)).toEqual(["cache-control"]);
  });

  it("leaves /sw.js's CSP alone: the WASM rule can't match it", async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const wasmRule = rules.find((r) => r.source.startsWith("/vendor/"));
    expect(wasmRule?.source.startsWith("/sw")).toBe(false);
    expect(rules.filter((r) => r.headers.some((h) => h.key.toLowerCase() === "content-security-policy")).map((r) => r.source)).toEqual([
      "/:path*",
      "/sw.js",
    ]);
  });

  it("lets any origin read the emails' self-hosted fonts (@font-face is CORS; the admin preview's sandboxed iframe is an opaque origin)", async () => {
    expect(await headersFor("/fonts/:path*")).toEqual({ "access-control-allow-origin": "*" });
    // Only the font files send a CORS header.
    const rules = (await nextConfig.headers?.()) ?? [];
    expect(rules.filter((r) => r.headers.some((h) => h.key.toLowerCase().startsWith("access-control-"))).map((r) => r.source)).toEqual([
      "/fonts/:path*",
    ]);
  });

  it("adds headers to no other path (deliberately: each rule above has a reason)", async () => {
    const rules = await nextConfig.headers?.();
    expect(rules?.map((r) => r.source)).toEqual([
      "/:path*",
      "/sw.js",
      "/checkout/:path*",
      "/waitlist/:path*",
      "/following/:path*",
      "/holder-messages/:path*",
      "/invite",
      "/organisers/join",
      "/tickets/accept",
      "/tickets/received/:path*",
      "/admin/sales/connected",
      "/auth/:path*",
      "/search",
      "/vendor/zxing-wasm/:path*",
      "/fonts/:path*",
    ]);
  });
});

describe("next.config: file tracing", () => {
  it("bundles the story card's fonts and the demo's sample photos with its route (read from disk at paths tracing can't follow)", () => {
    expect(nextConfig.outputFileTracingIncludes).toEqual({
      "/events/\\[slug\\]/story-card": ["./app/fonts/og/InstrumentSans-*.ttf", "./public/events/*.{jpg,jpeg,png,webp}"],
    });
    // Every file the patterns name is there: the four weights the renderer loads, and every sample photo.
    const fonts = readdirSync(path.join(process.cwd(), "app/fonts/og")).filter((f) => /^InstrumentSans-.*\.ttf$/.test(f));
    expect(fonts.sort()).toEqual(["InstrumentSans-Bold.ttf", "InstrumentSans-Medium.ttf", "InstrumentSans-Regular.ttf", "InstrumentSans-SemiBold.ttf"]);
    const photos = readdirSync(path.join(process.cwd(), "public/events")).filter((f) => f !== "README.md");
    expect(photos.length).toBeGreaterThan(0);
    for (const photo of photos) expect(photo).toMatch(/\.(jpg|jpeg|png|webp)$/);
  });
});

describe("next.config: link previews", () => {
  it("blocks on metadata for every user agent, so any link-preview fetcher finds og: tags in <head>", () => {
    const bots = nextConfig.htmlLimitedBots;
    expect(bots).toBeInstanceOf(RegExp);
    // Next tests the user-agent header against it. Telegram, Signal, Viber, Mastodon, Teams, an unknown fetcher, an empty header...
    for (const userAgent of [
      "TelegramBot (like TwitterBot)",
      "Mozilla/5.0 (compatible; Signal-Desktop)",
      "Viber",
      "Mastodon/4.3 (http.rb/5.2; +https://mastodon.example/)",
      "Mozilla/5.0 (Windows NT 10.0) SkypeUriPreview Preview/0.5 Teams",
      "facebookexternalhit/1.1",
      "Mozilla/5.0",
      "",
    ]) {
      expect((bots as RegExp).test(userAgent), userAgent).toBe(true);
    }
  });
});

describe("next.config: NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY guard", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("accepts it unset or blank (demo mode, CI), and any pk_test_ or pk_live_ key, e2e's placeholder included", () => {
    for (const value of [undefined, "", "   ", "pk_test_e2e_placeholder", "pk_live_" + "51AbCdEf", " pk_test_51AbCdEf\n"]) {
      expect(() => assertStripePublishableKey(value)).not.toThrow();
    }
  });

  it("refuses anything else, naming the variable and never the value", () => {
    const bad = [
      "sk_live_" + "51SecretValue",
      "sk_test_" + "51SecretValue",
      "rk_live_" + "51SecretValue",
      "whsec_" + "51SecretValue",
      "pk_51SecretValue",
      "PK_TEST_51SecretValue",
      "pk_prod_51SecretValue",
      "51SecretValue",
    ];
    for (const value of bad) {
      let message = "";
      try {
        assertStripePublishableKey(value);
      } catch (err) {
        message = err instanceof Error ? err.message : String(err);
      }
      expect(message).toMatch(/^NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY must be a Stripe publishable key/);
      expect(message).not.toContain("51SecretValue");
    }
  });

  it("runs when the config is loaded: a bad key fails the load (so `next build`), a good or missing one doesn't", async () => {
    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "sk_live_" + "51SecretValue");
    vi.resetModules();
    await expect(import("../next.config")).rejects.toThrow(/NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY must be/);

    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", "pk_test_e2e_placeholder");
    vi.resetModules();
    expect((await import("../next.config")).nextConfig.headers).toBeTypeOf("function");

    vi.stubEnv("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY", undefined);
    vi.resetModules();
    expect((await import("../next.config")).nextConfig.headers).toBeTypeOf("function");
  });
});

/** Google's logo (lib/auth/oauth-providers.ts), in OAUTH_LOGO_FILES order. */
const GOOGLE_FILES = ["google-g.svg"];

describe("next.config: the official sign-in logos must be there for each provider NEXT_PUBLIC_AUTH_PROVIDERS lists", () => {
  let dir = "";
  const publicDir = () => path.join(dir, "public");
  const addLogos = (...files: string[]) => {
    mkdirSync(path.join(publicDir(), "auth"), { recursive: true });
    for (const file of files) writeFileSync(path.join(publicDir(), "auth", file), "<svg/>");
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "sheltuh-logos-"));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("passes with no provider listed (the default), whatever is in public/auth", () => {
    for (const value of [undefined, "", " , ", "github"]) expect(() => assertOAuthLogos(value, publicDir())).not.toThrow();
  });

  it("fails naming every missing file (and where to read about them) for each listed provider", () => {
    addLogos("README.md");
    expect(() => assertOAuthLogos("google,apple", publicDir())).toThrow(
      "NEXT_PUBLIC_AUTH_PROVIDERS lists a provider whose official logo artwork is missing: " +
        "public/auth/google-g.svg, " +
        "public/auth/apple-logo-white.svg, public/auth/apple-logo-black.svg. " +
        "Add the files described in docs/auth-logos.md, or take the provider out of NEXT_PUBLIC_AUTH_PROVIDERS.",
    );
    addLogos("apple-logo-white.svg");
    expect(() => assertOAuthLogos("apple", publicDir())).toThrow(/missing: public\/auth\/apple-logo-black\.svg\. /);
  });

  it("passes once a provider's files are all there, checking only the providers listed", () => {
    expect(() => assertOAuthLogos("google", publicDir())).toThrow(/missing: public\/auth\/google-g\.svg\. /);
    addLogos("google-g.svg");
    expect(() => assertOAuthLogos("google", publicDir())).not.toThrow();
    expect(() => assertOAuthLogos("apple", publicDir())).toThrow(/apple-logo-white\.svg, public\/auth\/apple-logo-black\.svg/);
    addLogos("apple-logo-white.svg", "apple-logo-black.svg");
    expect(() => assertOAuthLogos(" Google , APPLE ", publicDir())).not.toThrow();
  });

  it("runs in the production-build phase only (`next build`, `next typegen`), so `next dev` and `next start` load without the files", () => {
    vi.spyOn(process, "cwd").mockReturnValue(dir);
    vi.stubEnv("NEXT_PUBLIC_AUTH_PROVIDERS", "google,apple");
    expect(() => config(PHASE_PRODUCTION_BUILD)).toThrow(/public\/auth\/google-g\.svg/);
    expect(config(PHASE_DEVELOPMENT_SERVER)).toBe(nextConfig);
    expect(config(PHASE_PRODUCTION_SERVER)).toBe(nextConfig);

    addLogos(...GOOGLE_FILES, "apple-logo-white.svg", "apple-logo-black.svg");
    expect(config(PHASE_PRODUCTION_BUILD)).toBe(nextConfig);

    vi.stubEnv("NEXT_PUBLIC_AUTH_PROVIDERS", "");
    rmSync(path.join(publicDir(), "auth"), { recursive: true });
    expect(config(PHASE_PRODUCTION_BUILD)).toBe(nextConfig);
  });
});

describe("error tracking's build step (withErrorTracking)", () => {
  it("without SENTRY_AUTH_TOKEN the config is exactly nextConfig: no Sentry plugin, no source map upload", () => {
    expect(withErrorTracking(nextConfig, {})).toBe(nextConfig);
    expect(withErrorTracking(nextConfig, { SENTRY_AUTH_TOKEN: "  ", SENTRY_DSN: "https://k@o1.ingest.sentry.io/2" })).toBe(nextConfig);
  });

  it("with SENTRY_AUTH_TOKEN it's wrapped by Sentry's plugin, keeping our own settings", () => {
    const wrapped = withErrorTracking(nextConfig, { SENTRY_AUTH_TOKEN: "sntrys_test", SENTRY_ORG: "sheltuh", SENTRY_PROJECT: "web" });
    expect(wrapped).not.toBe(nextConfig);
    expect(wrapped.images).toEqual(nextConfig.images);
    expect(wrapped.htmlLimitedBots).toEqual(nextConfig.htmlLimitedBots);
    expect(wrapped.headers).toBeTypeOf("function");
  });
});

describe("public/auth: Google's G is committed (docs/auth-logos.md)", () => {
  const repoPublic = path.resolve(import.meta.dirname, "../public");

  it("is there, so a build listing google passes", () => {
    expect(() => assertOAuthLogos("google", repoPublic)).not.toThrow();
  });

  it("is the four-colour G: Google's red, blue, yellow and green, with no scripts", () => {
    const svg = readFileSync(path.join(repoPublic, "auth", "google-g.svg"), "utf8");
    for (const fill of ["#EA4335", "#4285F4", "#FBBC05", "#34A853"]) expect(svg).toContain(`fill="${fill}"`);
    expect(svg).not.toMatch(/<script|\son\w+\s*=/i);
    // Google's own file (FirebaseUI's image/google.svg), unmodified: docs/auth-logos.md.
    expect(createHash("sha256").update(readFileSync(path.join(repoPublic, "auth", "google-g.svg"))).digest("hex")).toBe(
      "cbe9772630b9b72daf7c14eab28c6c86f88e07da9cb08487544e022e385ede1f",
    );
  });

  it("no longer ships the retired whole-button images", () => {
    for (const file of ["google-signin-light@2x.png", "google-signin-light@4x.png", "google-signin-dark@2x.png", "google-signin-dark@4x.png"]) {
      expect(existsSync(path.join(repoPublic, "auth", file))).toBe(false);
    }
  });
});

/** Pages that moved: a permanent redirect each, so links already out there still work. */
const PAGE_REDIRECTS = [
  { source: "/organisers", destination: "/organisers/apply", permanent: true },
  { source: "/partners", destination: "/organisers/apply", permanent: true },
];

describe("redirects", () => {
  it("sends /organisers and /partners to the organisers page, for good, with no page left behind them", async () => {
    expect(await nextConfig.redirects?.()).toEqual(expect.arrayContaining(PAGE_REDIRECTS));
    for (const { source } of PAGE_REDIRECTS) expect(existsSync(path.join(process.cwd(), "app", source, "page.tsx"))).toBe(false);
  });
});

describe("usage analytics' first-party proxy (/ingest)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  async function loadWith(key: string, host?: string) {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", key);
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", host ?? "");
    vi.resetModules();
    return (await import("../next.config")).nextConfig;
  }

  it("is absent without NEXT_PUBLIC_POSTHOG_KEY: no redirect rule, no headers, the trailing-slash redirect left alone", async () => {
    const off = await loadWith("");
    expect(off.skipTrailingSlashRedirect).toBeUndefined();
    expect(await off.redirects?.()).toEqual(PAGE_REDIRECTS);
    expect((await off.headers?.())?.some((rule) => rule.source.startsWith("/ingest"))).toBe(false);
  });

  it("with a key, keeps PostHog's slash-terminated endpoints and puts the trailing-slash redirect back for every other path", async () => {
    const on = await loadWith("phc_abc123", "https://eu.i.posthog.com");
    expect(on.skipTrailingSlashRedirect).toBe(true);
    const rules = (await on.redirects?.()) ?? [];
    expect(rules).toEqual([...PAGE_REDIRECTS, { source: "/:path((?!ingest(?:/|$)).+)/", destination: "/:path", permanent: true }]);
  });

  it("with a key, hardens the responses it relays", async () => {
    const on = await loadWith("phc_abc123");
    const rule = (await on.headers?.())?.find((r) => r.source === "/ingest/:path*");
    const byKey = Object.fromEntries((rule?.headers ?? []).map((h) => [h.key.toLowerCase(), h.value]));
    expect(byKey["x-content-type-options"]).toBe("nosniff");
    expect(byKey["content-security-policy"]).toBe("sandbox; default-src 'none'; frame-ancestors 'none'");
  });

  it("fails the build for a key that isn't a project key, without printing it", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phx_personal_secret_value");
    vi.resetModules();
    await expect(import("../next.config")).rejects.toThrow(/NEXT_PUBLIC_POSTHOG_KEY must be a PostHog project API key/);
    await import("../next.config").catch((err: unknown) => expect(String(err)).not.toContain("personal_secret_value"));
  });

  it("fails the build for a malformed host once a key is set, without printing it", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_abc123");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "us.i.posthog.com/typo-secret");
    vi.resetModules();
    await expect(import("../next.config")).rejects.toThrow(/NEXT_PUBLIC_POSTHOG_HOST/);
    await import("../next.config").catch((err: unknown) => expect(String(err)).not.toContain("typo-secret"));
  });
});
