import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APPLE_AUTHORIZATION_CODE_PATTERN,
  APPLE_SECRET_WARN_DAYS,
  APPLE_TIMEOUT_MS,
  APPLE_TOKEN_URL,
  createAppleSignIn,
  isAppleConfigProblem,
} from "@/lib/server/apple-sign-in";
import {
  APPLE_ACCESS_TOKEN,
  APPLE_CLIENT_ID,
  APPLE_CLIENT_SECRET,
  APPLE_CODE,
  APPLE_ENV,
  APPLE_NOW,
  APPLE_REFRESH_TOKEN,
  APPLE_SUB,
  APPLE_TOKENS,
  appleAnswering,
  appleClientSecret,
  appleIdToken,
  appleJwt,
  fakeApple,
  hangingResponse,
  jsonResponse,
  stalledBodyResponse,
} from "./helpers/apple";

/**
 * lib/server/apple-sign-in.ts against a stubbed fetch: Sign in with Apple's
 * REST API (POST /auth/token with an authorisation code, then POST
 * /auth/revoke), as Apple documents it. Apple itself isn't reached here (the
 * real revocation is an owner device smoke test, docs/DEPLOYMENT.md).
 */

afterEach(() => {
  vi.restoreAllMocks();
});

describe("createAppleSignIn", () => {
  it("is undefined, silently, with neither variable", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(createAppleSignIn({})).toBeUndefined();
    expect(createAppleSignIn({ APPLE_SIGN_IN_APP_CLIENT_ID: " ", APPLE_SIGN_IN_APP_CLIENT_SECRET: "" })).toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
    expect(createAppleSignIn(APPLE_ENV)).toBeDefined();
  });

  it("is undefined, logged by variable name and never a value, with one missing or either unusable", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const cases: Record<string, string>[] = [
      { APPLE_SIGN_IN_APP_CLIENT_ID: APPLE_CLIENT_ID },
      { APPLE_SIGN_IN_APP_CLIENT_SECRET: APPLE_CLIENT_SECRET },
      { ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_ID: "au.com.sheltuh.app/../x" },
      { ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_SECRET: "not-a-jwt" },
      // The website's secret (its Services ID), or one for another audience.
      { ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_SECRET: appleClientSecret("au.com.sheltuh.web") },
      { ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_SECRET: appleJwt({ sub: APPLE_CLIENT_ID, aud: "https://example.com" }) },
    ];
    for (const env of cases) expect(createAppleSignIn(env), JSON.stringify(Object.keys(env))).toBeUndefined();
    expect(errors).toHaveBeenCalledTimes(cases.length);
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("APPLE_SIGN_IN_APP_CLIENT_SECRET");
    expect(logged).toContain("APPLE_SIGN_IN_APP_CLIENT_ID");
    for (const value of [APPLE_CLIENT_SECRET, APPLE_CLIENT_SECRET.split(".")[1], APPLE_CLIENT_ID]) expect(logged).not.toContain(value);
  });

  it("warns once it's made, by variable name and days only, when the secret has no expiry or expires within 30 days; an error once expired", () => {
    const warns = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const make = (exp: number) =>
      createAppleSignIn({ ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_SECRET: appleClientSecret(APPLE_CLIENT_ID, exp) }, { now: () => APPLE_NOW });

    expect(make(APPLE_NOW + APPLE_SECRET_WARN_DAYS * 86_400)).toBeDefined();
    expect([warns.mock.calls.length, errors.mock.calls.length]).toEqual([0, 0]);

    expect(make(APPLE_NOW + 12 * 86_400 + 5)).toBeDefined();
    expect(warns.mock.calls.at(-1)?.[0]).toBe(
      "APPLE_SIGN_IN_APP_CLIENT_SECRET expires in 12 days: make a new one (npm run apple-client-secret) and redeploy.",
    );
    const noExpiry = appleJwt({ iss: "TEAMID1234", iat: APPLE_NOW, aud: "https://appleid.apple.com", sub: APPLE_CLIENT_ID });
    expect(createAppleSignIn({ ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_SECRET: noExpiry }, { now: () => APPLE_NOW })).toBeDefined();
    expect(warns.mock.calls.at(-1)?.[0]).toContain("APPLE_SIGN_IN_APP_CLIENT_SECRET has no expiry");
    expect(warns).toHaveBeenCalledTimes(2);

    // Still made (revocations then answer client_secret_expired without calling Apple), and said as an error.
    expect(make(APPLE_NOW)).toBeDefined();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0][0]).toContain("APPLE_SIGN_IN_APP_CLIENT_SECRET has expired");

    const logged = JSON.stringify([...warns.mock.calls, ...errors.mock.calls]);
    expect(logged).not.toContain(APPLE_CLIENT_SECRET.split(".")[1]);
  });

  it("trims spaces and line breaks pasted around the values", async () => {
    const { apple, form } = fakeApple(appleAnswering(), {
      env: { APPLE_SIGN_IN_APP_CLIENT_ID: ` ${APPLE_CLIENT_ID}\n`, APPLE_SIGN_IN_APP_CLIENT_SECRET: `${APPLE_CLIENT_SECRET}\n` },
    });
    expect(await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("revoked");
    expect([form(0).client_id, form(0).client_secret]).toEqual([APPLE_CLIENT_ID, APPLE_CLIENT_SECRET]);
  });
});

describe("revokeAuthorization", () => {
  it("exchanges the code, then revokes the refresh token, with our client id and secret", async () => {
    const { apple, fetch, form } = fakeApple();
    expect(await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("revoked");
    expect(fetch).toHaveBeenCalledTimes(2);

    const [tokenUrl, tokenInit] = fetch.mock.calls[0];
    expect(tokenUrl).toBe("https://appleid.apple.com/auth/token");
    expect(tokenInit?.method).toBe("POST");
    expect(tokenInit?.headers).toEqual({ "content-type": "application/x-www-form-urlencoded", accept: "application/json" });
    expect(form(0)).toEqual({ client_id: APPLE_CLIENT_ID, client_secret: APPLE_CLIENT_SECRET, code: APPLE_CODE, grant_type: "authorization_code" });
    expect(tokenInit?.signal).toBeInstanceOf(AbortSignal);
    // The body carries the secret and the code: a redirect is never followed.
    expect(tokenInit?.redirect).toBe("error");
    expect(tokenInit?.cache).toBe("no-store");

    const [revokeUrl, revokeInit] = fetch.mock.calls[1];
    expect(revokeUrl).toBe("https://appleid.apple.com/auth/revoke");
    expect(revokeInit?.method).toBe("POST");
    expect(form(1)).toEqual({
      client_id: APPLE_CLIENT_ID,
      client_secret: APPLE_CLIENT_SECRET,
      token: APPLE_REFRESH_TOKEN,
      token_type_hint: "refresh_token",
    });
    expect(revokeInit?.signal).toBeInstanceOf(AbortSignal);
    expect(revokeInit?.redirect).toBe("error");
  });

  it("revokes the access token when Apple sent no refresh token", async () => {
    const noRefresh: Partial<typeof APPLE_TOKENS> = { ...APPLE_TOKENS };
    delete noRefresh.refresh_token;
    const { apple, form } = fakeApple(appleAnswering(() => jsonResponse(noRefresh)));
    expect(await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("revoked");
    expect(form(1)).toMatchObject({ token: APPLE_ACCESS_TOKEN, token_type_hint: "access_token" });
  });

  it("matches any of the account's Apple subjects, and an audience list that includes our client id", async () => {
    expect(await fakeApple().apple.revokeAuthorization(APPLE_CODE, ["000999.other.0001", APPLE_SUB])).toBe("revoked");
    const listed = fakeApple(appleAnswering(() => jsonResponse({ ...APPLE_TOKENS, id_token: appleIdToken({ aud: ["other", APPLE_CLIENT_ID] }) })));
    expect(await listed.apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("revoked");
  });

  it("never revokes another Apple ID's authorisation, or one whose id_token isn't Apple's for us", async () => {
    const cases: [Record<string, unknown> | string | undefined, string][] = [
      [{ sub: "000999.someone.else.0001" }, "subject_mismatch"],
      [{ sub: 12345 }, "subject_mismatch"],
      [{ iss: "https://evil.example.com" }, "issuer_mismatch"],
      [{ aud: "au.com.sheltuh.web" }, "audience_mismatch"],
      [{ aud: ["au.com.sheltuh.web", "other"] }, "audience_mismatch"],
      ["not.a-jwt", "id_token_invalid"],
      [undefined, "id_token_invalid"],
    ];
    for (const [claims, outcome] of cases) {
      const id_token = typeof claims === "string" ? claims : claims === undefined ? undefined : appleIdToken(claims);
      const { apple, fetch } = fakeApple(appleAnswering(() => jsonResponse({ ...APPLE_TOKENS, id_token })));
      expect([JSON.stringify(claims), await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])]).toEqual([JSON.stringify(claims), outcome]);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
    // No subject to match: nothing matches.
    const { apple, fetch } = fakeApple();
    expect(await apple.revokeAuthorization(APPLE_CODE, [])).toBe("subject_mismatch");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("no token to revoke: `no_token`, and no revocation request", async () => {
    const { apple, fetch } = fakeApple(appleAnswering(() => jsonResponse({ id_token: appleIdToken(), token_type: "Bearer" })));
    expect(await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("no_token");
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("Apple's refusals: the status and Apple's own error value only, never anything else from the body", async () => {
    const cases: [() => Response, (() => Response) | undefined, string][] = [
      [() => jsonResponse({ error: "invalid_grant" }, 400), undefined, "exchange_http_400 invalid_grant"],
      [() => jsonResponse({ error: "invalid_client" }, 401), undefined, "exchange_http_401 invalid_client"],
      [() => jsonResponse({ error: `leaked ${APPLE_CODE}` }, 400), undefined, "exchange_http_400"],
      [() => new Response("<html>oops</html>", { status: 502 }), undefined, "exchange_http_502"],
      [() => new Response("not json", { status: 200 }), undefined, "exchange_bad_response"],
      [() => new Response("", { status: 200 }), undefined, "id_token_invalid"],
      [() => jsonResponse(APPLE_TOKENS), () => jsonResponse({ error: "invalid_request" }, 400), "revoke_http_400 invalid_request"],
      [() => jsonResponse(APPLE_TOKENS), () => new Response(null, { status: 503 }), "revoke_http_503"],
    ];
    for (const [tokens, revoke, outcome] of cases) {
      const { apple } = fakeApple(appleAnswering(tokens, revoke));
      expect(await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe(outcome);
    }
  });

  it("a network failure or a timeout is an outcome, never a throw", async () => {
    const down = fakeApple(() => {
      throw new TypeError("fetch failed");
    });
    expect(await down.apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("exchange_network");

    const notAnError = fakeApple(() => Promise.reject(new Error("boom")));
    expect(await notAnError.apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("exchange_network");

    const slowExchange = fakeApple(hangingResponse, { timeoutMs: 20 });
    expect(await slowExchange.apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("exchange_timeout");

    const slowRevoke = fakeApple((url, init) => (url === APPLE_TOKEN_URL ? jsonResponse(APPLE_TOKENS) : hangingResponse(url, init)), {
      timeoutMs: 20,
    });
    expect(await slowRevoke.apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("revoke_timeout");
    expect(slowRevoke.fetch).toHaveBeenCalledTimes(2);
  });

  it("a body that stalls after the headers is a timeout too (the signal covers the whole response)", async () => {
    const slowExchange = fakeApple(stalledBodyResponse, { timeoutMs: 20 });
    expect(await slowExchange.apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("exchange_timeout");
    expect(slowExchange.fetch).toHaveBeenCalledTimes(1);

    const slowRevoke = fakeApple((url, init) => (url === APPLE_TOKEN_URL ? jsonResponse(APPLE_TOKENS) : stalledBodyResponse(url, init)), {
      timeoutMs: 20,
    });
    expect(await slowRevoke.apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("revoke_timeout");
  });

  it(`gives each request ${APPLE_TIMEOUT_MS} ms by default`, async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const { apple } = fakeApple();
    await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB]);
    expect(timeout.mock.calls).toEqual([[APPLE_TIMEOUT_MS], [APPLE_TIMEOUT_MS]]);
  });

  it("both requests fit, after a deletion's 5-second lock timeout, in DELETE /api/me's maxDuration (the revocation runs after the response)", async () => {
    const { maxDuration } = await import("@/app/api/me/route");
    expect(5_000 + 2 * APPLE_TIMEOUT_MS).toBeLessThan(maxDuration * 1000);
  });

  it("an expired client secret: Apple isn't called", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const env = { ...APPLE_ENV, APPLE_SIGN_IN_APP_CLIENT_SECRET: appleClientSecret(APPLE_CLIENT_ID, APPLE_NOW) };
    const { apple, fetch } = fakeApple(appleAnswering(), { env });
    expect(await apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB])).toBe("client_secret_expired");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("revoking logs nothing itself", async () => {
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    await fakeApple(appleAnswering(() => jsonResponse({ error: "invalid_grant" }, 400))).apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB]);
    await fakeApple().apple.revokeAuthorization(APPLE_CODE, [APPLE_SUB]);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe("isAppleConfigProblem", () => {
  it("is an expired secret or Apple refusing our client, not Apple being down or the code being bad", () => {
    for (const yes of ["client_secret_expired", "exchange_http_400 invalid_client", "exchange_http_401 invalid_client", "revoke_http_400 invalid_client"] as const) {
      expect(isAppleConfigProblem(yes), yes).toBe(true);
    }
    for (const no of ["revoked", "subject_mismatch", "exchange_http_400 invalid_grant", "exchange_http_500", "exchange_timeout", "revoke_network"] as const) {
      expect(isAppleConfigProblem(no), no).toBe(false);
    }
  });
});

describe("APPLE_AUTHORIZATION_CODE_PATTERN", () => {
  it("takes Apple's codes, and nothing empty, with spaces, quotes or control characters, or past 1024 characters", () => {
    for (const ok of [APPLE_CODE, "c0ffee", "a".repeat(1024), "abc~+/=_-.123"]) expect(APPLE_AUTHORIZATION_CODE_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ["", "a b", "abc\n", 'a"b', "a'b", "a&b", "a%20b", "a".repeat(1025), "ü"]) {
      expect(APPLE_AUTHORIZATION_CODE_PATTERN.test(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});
