import { afterEach, describe, expect, it, vi } from "vitest";
import { register } from "@/instrumentation";
import { createStripeClient, stripeApiOverride } from "@/lib/server/stripe-client";

// The Stripe API host override is for load tests on test copies only
// (docs/load-testing.md): never on production, never with a live key.

const SK_TEST = "sk_test_" + "51ExampleOnlyNotARealKey";
const RK_TEST = "rk_test_" + "51ExampleOnlyNotARealKey";
const SK_LIVE = "sk_live_" + "51ExampleOnlyNotARealKey";
const RK_LIVE = "rk_live_" + "51ExampleOnlyNotARealKey";
const PK_LIVE = "pk_live_" + "51ExampleOnlyNotARealKey";

const local = { STRIPE_API_HOST: "127.0.0.1", STRIPE_API_PORT: "12111", STRIPE_API_PROTOCOL: "http" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** The host, port and protocol a client sends requests to (the SDK's own fields). */
function target(client: ReturnType<typeof createStripeClient>) {
  const api = client as unknown as { getApiField(name: string): unknown };
  return { host: api.getApiField("host"), port: api.getApiField("port"), protocol: api.getApiField("protocol") };
}

describe("stripeApiOverride", () => {
  it("is off when STRIPE_API_HOST is unset or blank, whatever the environment", () => {
    expect(stripeApiOverride({ STRIPE_SECRET_KEY: SK_LIVE, VERCEL_ENV: "production" })).toBeUndefined();
    expect(stripeApiOverride({ STRIPE_SECRET_KEY: SK_TEST, STRIPE_API_HOST: "  " })).toBeUndefined();
    expect(stripeApiOverride({})).toBeUndefined();
  });

  it("points a test-mode key at the stand-in, outside production", () => {
    expect(stripeApiOverride({ ...local, STRIPE_SECRET_KEY: SK_TEST })).toEqual({ host: "127.0.0.1", port: 12111, protocol: "http" });
    expect(stripeApiOverride({ ...local, STRIPE_SECRET_KEY: RK_TEST, VERCEL_ENV: "preview" })).toEqual({
      host: "127.0.0.1",
      port: 12111,
      protocol: "http",
    });
    // No port: the protocol's own; no protocol: https.
    expect(stripeApiOverride({ STRIPE_API_HOST: "standin.example.test", STRIPE_SECRET_KEY: SK_TEST })).toEqual({
      host: "standin.example.test",
      protocol: "https",
    });
  });

  it("refuses the production deployment, even with a test key", () => {
    expect(() => stripeApiOverride({ ...local, STRIPE_SECRET_KEY: SK_TEST, VERCEL_ENV: "production" })).toThrow(
      /production deployment: refused/,
    );
    expect(() => stripeApiOverride({ ...local, STRIPE_SECRET_KEY: SK_TEST, VERCEL_ENV: " production\n" })).toThrow(/refused/);
  });

  it("refuses any Vercel deployment that isn't a preview or development one", () => {
    const base = { ...local, STRIPE_SECRET_KEY: SK_TEST, VERCEL: "1" };
    for (const vercelEnv of [undefined, "", "staging", "Production", "production"]) {
      expect(() => stripeApiOverride({ ...base, VERCEL_ENV: vercelEnv })).toThrow(/refused/);
    }
    expect(() => stripeApiOverride({ ...base, VERCEL_ENV: "staging" })).toThrow(/isn't a preview or development one/);
    expect(stripeApiOverride({ ...base, VERCEL_ENV: "preview" })).toMatchObject({ host: "127.0.0.1" });
    expect(stripeApiOverride({ ...base, VERCEL_ENV: " development " })).toMatchObject({ host: "127.0.0.1" });
    // Off Vercel (VERCEL unset or blank): a local run, as before.
    expect(stripeApiOverride({ ...local, STRIPE_SECRET_KEY: SK_TEST, VERCEL: " " })).toMatchObject({ host: "127.0.0.1" });
  });

  it("refuses NEXT_PUBLIC_SITE_URL on the production site, however it's written", () => {
    const base = { ...local, STRIPE_SECRET_KEY: SK_TEST, VERCEL: "1", VERCEL_ENV: "preview" };
    for (const site of [
      "https://sheltuh.com.au",
      "https://www.sheltuh.com.au/",
      "https://SHELTUH.com.au/events",
      "http://sheltuh.com.au.",
      "https://www.sheltuh.com.au:443",
      " https://sheltuh.com.au \n",
      "sheltuh.com.au",
      "www.sheltuh.com.au/path",
    ]) {
      expect(() => stripeApiOverride({ ...base, NEXT_PUBLIC_SITE_URL: site })).toThrow(/production site: refused/);
    }
    for (const site of ["https://preview.sheltuh.com.au", "https://sheltuh-git-load.vercel.app", "http://localhost:3000", "https://sheltuh.com.au.example.test"]) {
      expect(stripeApiOverride({ ...base, NEXT_PUBLIC_SITE_URL: site })).toMatchObject({ host: "127.0.0.1" });
    }
  });

  it("refuses a live secret key (and anything that isn't a test key), never quoting it", () => {
    for (const key of [SK_LIVE, RK_LIVE, ` ${SK_LIVE}`, "", "whsec_123", "pk_test_123"]) {
      let message = "";
      try {
        stripeApiOverride({ ...local, STRIPE_SECRET_KEY: key });
      } catch (err) {
        message = (err as Error).message;
      }
      expect(message).toMatch(/needs a test-mode STRIPE_SECRET_KEY/);
      expect(message).not.toContain("51ExampleOnly");
    }
    expect(() => stripeApiOverride({ ...local })).toThrow(/test-mode STRIPE_SECRET_KEY/);
  });

  it("refuses a live publishable key alongside it", () => {
    expect(() => stripeApiOverride({ ...local, STRIPE_SECRET_KEY: SK_TEST, NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: PK_LIVE })).toThrow(
      /live publishable key/,
    );
  });

  it("refuses a malformed host, port or protocol, and a port or protocol without a host", () => {
    const base = { STRIPE_SECRET_KEY: SK_TEST };
    for (const host of ["http://127.0.0.1", "127.0.0.1:12111", "stand-in/v1", "user@host", "a b", "-bad.example"]) {
      expect(() => stripeApiOverride({ ...base, STRIPE_API_HOST: host })).toThrow(/bare host name/);
    }
    for (const port of ["0", "65536", "12a", "-1", "1.5"]) {
      expect(() => stripeApiOverride({ ...base, STRIPE_API_HOST: "localhost", STRIPE_API_PORT: port })).toThrow(/port number/);
    }
    expect(() => stripeApiOverride({ ...base, STRIPE_API_HOST: "localhost", STRIPE_API_PROTOCOL: "ftp" })).toThrow(/"http" or "https"/);
    expect(() => stripeApiOverride({ ...base, STRIPE_API_PORT: "12111" })).toThrow(/only apply with STRIPE_API_HOST/);
    expect(() => stripeApiOverride({ ...base, STRIPE_API_PROTOCOL: "http" })).toThrow(/only apply with STRIPE_API_HOST/);
  });
});

describe("createStripeClient", () => {
  it("talks to api.stripe.com when there's no override", () => {
    expect(target(createStripeClient(SK_TEST, {}))).toEqual({ host: "api.stripe.com", port: "443", protocol: "https" });
  });

  it("talks to the stand-in when the override is allowed, logging its host and never the key", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(target(createStripeClient(SK_TEST, local))).toEqual({ host: "127.0.0.1", port: 12111, protocol: "http" });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("http://127.0.0.1:12111");
    expect(JSON.stringify(warn.mock.calls)).not.toContain("51ExampleOnly");
  });

  it("refuses to make a client on production or with a live key", () => {
    expect(() => createStripeClient(SK_TEST, { ...local, VERCEL_ENV: "production" })).toThrow(/production deployment: refused/);
    expect(() => createStripeClient(SK_LIVE, local)).toThrow(/test-mode STRIPE_SECRET_KEY/);
    expect(() => createStripeClient(RK_LIVE, local)).toThrow(/test-mode STRIPE_SECRET_KEY/);
  });
});

describe("instrumentation register (server start)", () => {
  it("stops a Node server from starting on a non-preview Vercel deployment or the production site URL", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("STRIPE_API_HOST", "127.0.0.1");
    vi.stubEnv("STRIPE_SECRET_KEY", SK_TEST);
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "staging");
    await expect(register()).rejects.toThrow(/isn't a preview or development one/);
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://www.sheltuh.com.au");
    await expect(register()).rejects.toThrow(/production site: refused/);
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview.sheltuh.com.au");
    await expect(register()).resolves.toBeUndefined();
  });

  it("stops a Node server from starting with the override on production or with a live key", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("STRIPE_API_HOST", "127.0.0.1");
    vi.stubEnv("STRIPE_API_PORT", "12111");
    vi.stubEnv("STRIPE_API_PROTOCOL", "http");
    vi.stubEnv("STRIPE_SECRET_KEY", SK_TEST);
    vi.stubEnv("VERCEL_ENV", "production");
    await expect(register()).rejects.toThrow(/production deployment: refused/);

    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("STRIPE_SECRET_KEY", SK_LIVE);
    await expect(register()).rejects.toThrow(/test-mode STRIPE_SECRET_KEY/);

    vi.stubEnv("STRIPE_SECRET_KEY", SK_TEST);
    await expect(register()).resolves.toBeUndefined();
  });

  it("does nothing without the override, or outside the Node runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("STRIPE_API_HOST", "");
    vi.stubEnv("STRIPE_SECRET_KEY", SK_LIVE);
    vi.stubEnv("VERCEL_ENV", "production");
    await expect(register()).resolves.toBeUndefined();

    vi.stubEnv("NEXT_RUNTIME", "edge");
    vi.stubEnv("STRIPE_API_HOST", "127.0.0.1");
    await expect(register()).resolves.toBeUndefined();
  });
});
