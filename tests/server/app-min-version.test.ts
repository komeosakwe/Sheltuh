import { afterEach, describe, expect, it, vi } from "vitest";
import type { Deps } from "@/lib/server/deps";
import { UPDATE_REQUIRED } from "@/lib/server/app-min-version";
import { APP_STORE_LINKS } from "@/lib/door-app";
import { okPrivate } from "@/lib/server/http";
import { runHandler } from "@/lib/server/route";

// Old app versions (docs/architecture.md): one check, in runHandler, that every API route goes through.

/** As the app writes it (mobile/src/api/user-agent.ts, pinned in mobile/__tests__/api-client.test.ts). The web's tests can't load the app's files. */
const appUserAgent = (version: string, os: "ios" | "android") => `Sheltuh-app/${version} (${os})`;

const handler = vi.fn(async () => okPrivate({ ok: true }));
const links = { ...APP_STORE_LINKS };

afterEach(() => {
  vi.unstubAllEnvs();
  handler.mockClear();
  Object.assign(APP_STORE_LINKS, links);
});

async function ask(minimum: string | undefined, userAgent: string | null) {
  vi.stubEnv("APP_MIN_VERSION", minimum);
  const req = new Request("https://sheltuh.test/api/x", { headers: userAgent === null ? {} : { "user-agent": userAgent } });
  return runHandler(handler, req, {}, {} as Deps);
}

describe("APP_MIN_VERSION", () => {
  it.each([
    ["1.0.0", "1.0.1"],
    ["1.9.0", "1.10.0"],
    ["1.9.9", "2"],
    ["0.1.0", "1.0.0"],
    ["1.2.0-beta.1", "1.2.1"],
  ])("app %s is refused below %s, before the route runs, and never cached", async (version, minimum) => {
    const res = await ask(minimum, appUserAgent(version, "ios"));
    expect(res.status).toBe(426);
    expect(await res.json()).toEqual({ error: UPDATE_REQUIRED, code: "app_update_required" });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ["1.0.0", "1.0.0"],
    ["1.0.0", "1"],
    ["1", "1.0.0"],
    ["1.10.0", "1.9.0"],
    ["1.0.0", undefined],
    ["1.0.0", ""],
    ["1.0.0", "latest"],
    ["1.0.0", "v2"],
  ])("app %s goes on with the minimum %j", async (version, minimum) => {
    expect((await ask(minimum, appUserAgent(version, "android"))).status).toBe(200);
  });

  it.each([
    null,
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    "Stripe/1.0 (+https://stripe.com/docs/webhooks)",
    "vercel-cron/1.0",
    "Mozilla/5.0 Sheltuh-app/0.1.0 (ios)",
  ])("never the website or a service: %j", async (userAgent) => {
    expect((await ask("99.0.0", userAgent)).status).toBe(200);
  });

  it("carries the phone's own store listing once it's published", async () => {
    Object.assign(APP_STORE_LINKS, { appStore: "https://apps.apple.com/app/id1", googlePlay: "https://play.google.com/store/apps/details?id=x" });
    expect((await (await ask("2.0.0", appUserAgent("1.0.0", "ios"))).json()).storeUrl).toBe(APP_STORE_LINKS.appStore);
    expect((await (await ask("2.0.0", appUserAgent("1.0.0", "android"))).json()).storeUrl).toBe(APP_STORE_LINKS.googlePlay);
  });
});
