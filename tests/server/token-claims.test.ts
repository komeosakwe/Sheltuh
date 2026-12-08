import { describe, expect, it } from "vitest";
import { authenticatedAtFromToken, MAX_FUTURE_SKEW_SECONDS } from "@/lib/server/token-claims";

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
