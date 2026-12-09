import { describe, expect, it } from "vitest";
import { authenticatedAtFromToken, MAX_FUTURE_SKEW_SECONDS, SIGN_IN_AMR_METHODS } from "@/lib/server/token-claims";

// lib/server/token-claims.ts: the session's sign-in time from an access token Supabase Auth already accepted.

const USER = "6f1d2c3b-4a59-4e6f-8a7b-9c0d1e2f3a4b";
const NOW = 1_800_000_000;

const part = (value: unknown) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/** A token shaped like Supabase's (the signature is never looked at here). */
function token(payload: unknown, header: unknown = { alg: "ES256", typ: "JWT" }): string {
  return `${part(header)}.${part(payload)}.c2lnbmF0dXJl`;
}

const read = (t: string, now = NOW) => authenticatedAtFromToken(t, USER, now);

describe("authenticatedAtFromToken", () => {
  it("reads a password sign-in's time", () => {
    expect(read(token({ sub: USER, amr: [{ method: "password", timestamp: NOW - 30 }] }))).toBe(NOW - 30);
  });

  it("takes the latest of several entries (e.g. a password, then an OAuth link)", () => {
    const amr = [
      { method: "oauth", timestamp: NOW - 50 },
      { method: "password", timestamp: NOW - 400 },
      { method: "otp", timestamp: NOW - 20 },
    ];
    expect(read(token({ sub: USER, amr }))).toBe(NOW - 20);
  });

  it.each(["password", "otp", "magiclink", "oauth", "sso/saml", "recovery", "invite", "email/signup"])(
    "reads a sign-in by %s",
    (method) => {
      expect(read(token({ sub: USER, amr: [{ method, timestamp: NOW - 30 }] }))).toBe(NOW - 30);
    },
  );

  it("allows exactly those sign-in methods", () => {
    expect([...SIGN_IN_AMR_METHODS].sort()).toEqual(
      ["email/signup", "invite", "magiclink", "oauth", "otp", "password", "recovery", "sso/saml"],
    );
  });

  // Not a sign-in: a second factor (verifying a newly enrolled TOTP factor adds a fresh entry, no password needed),
  // Supabase as another app's OAuth server, an anonymous session, a refresh, an email change, an unknown name.
  it.each([
    "totp",
    "mfa/totp",
    "mfa/phone",
    "mfa/webauthn",
    "mfa/recovery_code",
    "oauth_provider/authorization_code",
    "anonymous",
    "token_refresh",
    "email_change",
    "web3",
    "Password",
    "pwd",
    "something_new",
    "",
  ])("skips a %j entry: on its own the token says nothing", (method) => {
    expect(read(token({ sub: USER, amr: [{ method, timestamp: NOW - 5 }] }))).toBeUndefined();
  });

  it("skips entries with no method, or a method that isn't a string", () => {
    for (const method of [undefined, null, 1, ["password"], { method: "password" }]) {
      expect(read(token({ sub: USER, amr: [{ method, timestamp: NOW - 5 }] })), JSON.stringify(method)).toBeUndefined();
    }
  });

  it("in a mixed list, a fresh second factor never stands in for a stale sign-in", () => {
    // A stale-session holder enrols and verifies a TOTP factor: the token's freshest entry is the factor.
    const stale = NOW - 3600;
    expect(read(token({ sub: USER, amr: [{ method: "password", timestamp: stale }, { method: "totp", timestamp: NOW - 5 }] }))).toBe(stale);
    expect(
      read(
        token({
          sub: USER,
          amr: [
            { method: "mfa/totp", timestamp: NOW - 1 },
            { method: "oauth", timestamp: stale },
            { method: "token_refresh", timestamp: NOW - 2 },
            { method: "anonymous", timestamp: NOW - 3 },
            { method: "oauth_provider/authorization_code", timestamp: NOW - 4 },
          ],
        }),
      ),
    ).toBe(stale);
    // A real sign-in after the factor still counts.
    expect(read(token({ sub: USER, amr: [{ method: "totp", timestamp: NOW - 50 }, { method: "otp", timestamp: NOW - 10 }] }))).toBe(NOW - 10);
    // Only non-sign-in entries: nothing.
    expect(read(token({ sub: USER, amr: [{ method: "anonymous", timestamp: NOW - 1 }, { method: "totp", timestamp: NOW - 1 }] }))).toBeUndefined();
  });

  it("a non-sign-in entry from the future still spoils the answer (fails closed)", () => {
    expect(
      read(token({ sub: USER, amr: [{ method: "password", timestamp: NOW - 10 }, { method: "totp", timestamp: NOW + 3600 }] })),
    ).toBeUndefined();
  });

  it("skips entries without a usable time and keeps the rest", () => {
    const amr = [{ method: "password" }, { method: "otp", timestamp: "1799999990" }, null, 7, { method: "oauth", timestamp: NOW - 5 }];
    expect(read(token({ sub: USER, amr }))).toBe(NOW - 5);
  });

  it("is undefined for RFC 8176's plain-string form (no time in it)", () => {
    expect(read(token({ sub: USER, amr: ["pwd", "mfa"] }))).toBeUndefined();
  });

  it("is undefined when amr is missing, empty or not a list", () => {
    expect(read(token({ sub: USER }))).toBeUndefined();
    expect(read(token({ sub: USER, amr: [] }))).toBeUndefined();
    expect(read(token({ sub: USER, amr: { method: "password", timestamp: NOW } }))).toBeUndefined();
    expect(read(token({ sub: USER, amr: "password" }))).toBeUndefined();
  });

  it("is undefined for odd timestamps: fractional, negative, zero, unsafe", () => {
    for (const timestamp of [NOW - 0.5, -1, 0, Number.MAX_SAFE_INTEGER + 2]) {
      expect(read(token({ sub: USER, amr: [{ method: "password", timestamp }] })), String(timestamp)).toBeUndefined();
    }
  });

  it("is undefined for another account's token (sub), or none", () => {
    expect(read(token({ sub: "someone-else", amr: [{ method: "password", timestamp: NOW }] }))).toBeUndefined();
    expect(read(token({ amr: [{ method: "password", timestamp: NOW }] }))).toBeUndefined();
  });

  it("allows a little clock skew into the future, and no more", () => {
    const at = (timestamp: number) => read(token({ sub: USER, amr: [{ method: "password", timestamp }] }));
    expect(at(NOW + MAX_FUTURE_SKEW_SECONDS)).toBe(NOW + MAX_FUTURE_SKEW_SECONDS);
    expect(at(NOW + MAX_FUTURE_SKEW_SECONDS + 1)).toBeUndefined();
    // One entry too far ahead spoils the token's answer: it's never read as "recent".
    expect(read(token({ sub: USER, amr: [{ method: "password", timestamp: NOW - 10 }, { method: "otp", timestamp: NOW + 3600 }] }))).toBeUndefined();
  });

  it("is undefined for anything that isn't a three-part token with a JSON object payload", () => {
    for (const t of [
      "",
      "opaque-token",
      `${part({ alg: "none" })}.${part({ sub: USER })}`,
      `${token({ sub: USER, amr: [{ method: "password", timestamp: NOW }] })}.extra`,
      `${part({})}.not base64!.sig`,
      `${part({})}.${part("not json")}.sig`,
      `${part({})}.${part([1, 2])}.sig`,
      `${part({})}.${part("null")}.sig`,
    ]) {
      expect(read(t), t).toBeUndefined();
    }
  });

  it("refuses an oversized token without decoding it", () => {
    const huge = token({ sub: USER, amr: [{ method: "password", timestamp: NOW }], pad: "x".repeat(20_000) });
    expect(read(huge)).toBeUndefined();
  });

  it("defaults to the real clock", () => {
    const now = Math.floor(Date.now() / 1000);
    expect(authenticatedAtFromToken(token({ sub: USER, amr: [{ method: "password", timestamp: now - 1 }] }), USER)).toBe(now - 1);
  });
});
