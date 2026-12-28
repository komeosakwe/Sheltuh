import type { Page } from "@playwright/test";
import type { AdminSummary } from "@/lib/api/types";

/**
 * A signed-in admin, with stand-ins for what two-step sign-in talks to (e2e/admin-two-step.spec.ts):
 * Supabase Auth's MFA endpoints (the real client in the browser calls them under /supabase-mock) and
 * this app's API, which asks for a code first (403 `mfa_required`) when `requireCode` is on and the
 * session's token isn't the one a right code gives.
 */

const DAY = 86_400_000;
const now = Date.now();

export const RIGHT_CODE = "123456";
export const SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
export const VERIFIED_FACTOR = "factor-verified";

/** An access token shaped as Supabase Auth's (header.payload.signature), carrying its level. */
function accessToken(aal: "aal1" | "aal2"): string {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "u-admin", aal, exp: Math.floor(now / 1000) + 31_536_000 })}.e2e`;
}
const AAL1 = accessToken("aal1");
const AAL2 = accessToken("aal2");

const SUMMARY: AdminSummary = {
  reportsOpen: { count: 0, oldestAt: null },
  eventsPending: { count: 0, soonestStartsAt: null, startingSoon: 0, startingSoonHours: 72 },
  organisersPending: { count: 0, oldestAt: null },
  emailsFailed: { count: 0 },
  emailsRetrying: { count: 0 },
  doorEvents: { count: 0, windowHours: 24 },
  eventsPublishedByOrganisers: { count: 0, windowHours: 72 },
};

interface Factor {
  id: string;
  factor_type: "totp";
  status: "verified" | "unverified";
  created_at: string;
  updated_at: string;
}

export interface TwoStepWorld {
  /** Supabase Auth's factors for the admin, as they stand. */
  factors: Factor[];
  /** Paths of the app's own API that answered `mfa_required`. */
  refused: string[];
  /** Every request made to Supabase Auth's MFA endpoints ("POST /factors", …). */
  authCalls: string[];
  /** Supabase Auth can't be reached from now on (requests fail). */
  offline: boolean;
}

export async function signedInAsAdminWithTwoStep(
  page: Page,
  options: {
    /** ADMIN_REQUIRE_MFA on the server. */
    requireCode?: boolean;
    /** The admin's authenticator app is already set up. */
    enrolled?: boolean;
  } = {},
): Promise<TwoStepWorld> {
  const stamp = new Date(now - DAY).toISOString();
  const world: TwoStepWorld = {
    factors: options.enrolled ? [{ id: VERIFIED_FACTOR, factor_type: "totp", status: "verified", created_at: stamp, updated_at: stamp }] : [],
    refused: [],
    authCalls: [],
    offline: false,
  };
  const user = () => ({
    id: "u-admin",
    aud: "authenticated",
    role: "authenticated",
    email: "admin@sheltuh.example",
    email_confirmed_at: new Date(now - 300 * DAY).toISOString(),
    app_metadata: { provider: "email", role: "admin" },
    user_metadata: {},
    created_at: new Date(now - 300 * DAY).toISOString(),
    factors: world.factors,
  });
  const session = (token: string) => ({
    access_token: token,
    token_type: "bearer",
    expires_in: 31_536_000,
    expires_at: Math.floor(now / 1000) + 31_536_000,
    refresh_token: "r",
    user: user(),
  });
  await page.addInitScript((s) => {
    // Once: a reload keeps the session the page has by then (a code entered moves it to aal2).
    if (!localStorage.getItem("sb-127-auth-token")) localStorage.setItem("sb-127-auth-token", JSON.stringify(s));
  }, session(AAL1));

  let made = 0;
  await page.route("**/supabase-mock/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/auth\/v1/, "");
    const method = request.method();
    if (world.offline) return route.abort("internetdisconnected");
    if (path === "/user" && method === "GET") return route.fulfill({ json: user() });
    if (!path.startsWith("/factors")) return route.fulfill({ status: 200, json: {} });
    world.authCalls.push(`${method} ${path}`);

    if (path === "/factors" && method === "POST") {
      const id = `factor-new-${++made}`;
      world.factors.push({ id, factor_type: "totp", status: "unverified", created_at: stamp, updated_at: stamp });
      const uri = `otpauth://totp/Sheltuh:admin@sheltuh.example?secret=${SECRET}&issuer=Sheltuh`;
      return route.fulfill({ json: { id, type: "totp", totp: { qr_code: "<svg/>", secret: SECRET, uri } } });
    }
    const [, factorId, action] = /^\/factors\/([^/]+)(?:\/(challenge|verify))?$/.exec(path) ?? [];
    const factor = world.factors.find((f) => f.id === factorId);
    if (!factor) return route.fulfill({ status: 404, json: { code: 404, error_code: "mfa_factor_not_found", msg: "Factor not found" } });
    if (method === "DELETE" && !action) {
      world.factors = world.factors.filter((f) => f.id !== factorId);
      return route.fulfill({ json: { id: factorId } });
    }
    if (action === "challenge") {
      return route.fulfill({ json: { id: `challenge-${factorId}`, type: "totp", expires_at: Math.floor(Date.now() / 1000) + 300 } });
    }
    if (action === "verify") {
      const body = request.postDataJSON() as { code?: string };
      if (body.code !== RIGHT_CODE) {
        return route.fulfill({
          status: 422,
          json: { code: 422, error_code: "mfa_verification_failed", msg: "Invalid TOTP code entered" },
        });
      }
      factor.status = "verified";
      return route.fulfill({ json: session(AAL2) });
    }
    return route.fulfill({ status: 404, json: {} });
  });

  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const admin = path.startsWith("/api/admin/");
    if (admin && options.requireCode && request.headers().authorization !== `Bearer ${AAL2}`) {
      world.refused.push(path);
      return route.fulfill({ status: 403, json: { error: "Enter your two-step sign-in code to continue.", code: "mfa_required" } });
    }
    if (path === "/api/admin/summary") return route.fulfill({ json: SUMMARY });
    if (admin) return route.fulfill({ json: { items: [] } });
    if (path === "/api/conversations/unread") return route.fulfill({ json: { count: 0 } });
    if (path === "/api/profiles/me") return route.fulfill({ json: { displayName: "Admin", suspended: false } });
    return route.fulfill({ status: 404, json: { error: "not mocked in e2e" } });
  });
  return world;
}
