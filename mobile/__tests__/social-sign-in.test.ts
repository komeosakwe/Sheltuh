import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import * as AppleAuthentication from "expo-apple-authentication";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { GoogleSignin } from "@react-native-google-signin/google-signin";
import { Platform } from "react-native";
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { socialSignInErrorCopy } from "~/auth/auth-errors";
import { loadGoogleSignInModule } from "~/auth/google-sign-in-module";
import {
  configuredProviders,
  emailClaimOf,
  endProviderSession,
  getProviderToken,
  isAppleSignInAvailable,
  PROVIDER_SIGN_OUT_TIMEOUT_MS,
  SocialSignInError,
  tokenOriginIsSafe,
} from "~/auth/social-sign-in";
import type { SocialSignInEnv } from "~/config/env";
import { appleCredential, coded, idToken } from "./social-mocks";

// The native modules, mocked per call (never the library's global mock), so each test says how the sheet ends.
jest.mock("expo-apple-authentication", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").appleAuthenticationMock());
jest.mock("expo-crypto", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").expoCryptoMock());
jest.mock("@react-native-google-signin/google-signin", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").googleSignInMock());
jest.mock("~/auth/google-sign-in-module", () => jest.requireActual<typeof import("./social-mocks")>("./social-mocks").googleLoaderMock());

const apple = jest.mocked(AppleAuthentication);
const google = jest.mocked(GoogleSignin);

const WEB_ID = "123456789012-webclient0abc.apps.googleusercontent.com";
const IOS_ID = "123456789012-iosclient0def.apps.googleusercontent.com";
const BOTH: SocialSignInEnv = { authProviders: "google,apple", googleWebClientId: WEB_ID, googleIosClientId: IOS_ID };

function googleUser(token: string | null) {
  return {
    type: "success" as const,
    data: {
      user: { id: "g-1", name: null, email: "fan@example.com", photo: null, familyName: null, givenName: null },
      scopes: [],
      idToken: token,
      serverAuthCode: null,
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  apple.isAvailableAsync.mockResolvedValue(true);
  google.hasPlayServices.mockResolvedValue(true);
  google.signOut.mockResolvedValue(null);
});
afterEach(() => jest.restoreAllMocks());

describe("which providers a build offers", () => {
  it("offers neither with the flag unset (the default) or empty", () => {
    expect(configuredProviders({ authProviders: undefined, googleWebClientId: WEB_ID, googleIosClientId: IOS_ID }, "ios", false)).toEqual([]);
    expect(configuredProviders({ ...BOTH, authProviders: "" }, "ios", false)).toEqual([]);
  });

  it("offers Apple then Google on iOS, whatever the flag's order, reading it as the web does", () => {
    expect(configuredProviders(BOTH, "ios", false)).toEqual(["apple", "google"]);
    expect(configuredProviders({ ...BOTH, authProviders: " Apple , GOOGLE ,facebook," }, "ios", false)).toEqual(["apple", "google"]);
  });

  it("hides Apple on Android", () => {
    expect(configuredProviders(BOTH, "android", false)).toEqual(["google"]);
    expect(configuredProviders({ ...BOTH, authProviders: "apple" }, "android", false)).toEqual([]);
  });

  it("hides Google without both well-formed client IDs", () => {
    expect(configuredProviders({ ...BOTH, googleIosClientId: undefined }, "ios", false)).toEqual(["apple"]);
    expect(configuredProviders({ ...BOTH, googleWebClientId: "" }, "android", false)).toEqual([]);
    expect(configuredProviders({ ...BOTH, googleWebClientId: "not-a-client-id" }, "ios", false)).toEqual(["apple"]);
  });

  it("offers nothing when the token would go to Supabase over plain http outside a development build", () => {
    expect(configuredProviders(BOTH, "ios", false, false)).toEqual([]);
    expect(tokenOriginIsSafe("https://project.supabase.co", false)).toBe(true);
    expect(tokenOriginIsSafe("http://project.supabase.co", false)).toBe(false);
    expect(tokenOriginIsSafe("http://192.168.1.20:54321", false)).toBe(false);
    // A development build may use a local Supabase on this computer or the local network, never a remote http one.
    expect(tokenOriginIsSafe("http://192.168.1.20:54321", true)).toBe(true);
    expect(tokenOriginIsSafe("http://project.supabase.co", true)).toBe(false);
    expect(tokenOriginIsSafe("", true)).toBe(false);
  });

  it("offers nothing in Expo Go", () => {
    expect(configuredProviders(BOTH, "ios", true)).toEqual([]);
    jest.replaceProperty(Constants, "executionEnvironment", ExecutionEnvironment.StoreClient);
    expect(configuredProviders(BOTH, "ios")).toEqual([]);
  });

  it("asks the device whether Apple is available, and never on Android", async () => {
    await expect(isAppleSignInAvailable()).resolves.toBe(true);
    apple.isAvailableAsync.mockRejectedValueOnce(new Error("boom"));
    await expect(isAppleSignInAvailable()).resolves.toBe(false);
    jest.replaceProperty(Platform, "OS", "android");
    apple.isAvailableAsync.mockClear();
    await expect(isAppleSignInAvailable()).resolves.toBe(false);
    expect(apple.isAvailableAsync).not.toHaveBeenCalled();
  });
});

describe("Apple", () => {
  it("sends Apple the SHA-256 of the nonce it hands on for Supabase, asking for the email only", async () => {
    const token = idToken({ sub: "apple-user", email: "abc@privaterelay.appleid.com" });
    apple.signInAsync.mockResolvedValueOnce(appleCredential(token));
    const result = await getProviderToken("apple", BOTH);
    if (result.type !== "token") throw new Error("expected a token");
    expect(result.token).toEqual({
      provider: "apple",
      idToken: token,
      nonce: expect.stringMatching(/^[0-9a-f]{64}$/),
      email: "abc@privaterelay.appleid.com",
      // Apple's single-use code, for the delete screen's revocation (a sign-in drops it).
      authorizationCode: "code",
    });
    const options = apple.signInAsync.mock.calls[0]?.[0];
    expect(options?.requestedScopes).toEqual([AppleAuthentication.AppleAuthenticationScope.EMAIL]);
    expect(options?.nonce).toBe(createHash("sha256").update(result.token.nonce ?? "").digest("hex"));
    expect(options?.nonce).not.toBe(result.token.nonce);
  });

  it("hands on no authorization code when Apple gave none", async () => {
    apple.signInAsync.mockResolvedValueOnce({ ...appleCredential(idToken({ email: "a@example.com" })), authorizationCode: null });
    const result = await getProviderToken("apple", BOTH);
    if (result.type !== "token") throw new Error("expected a token");
    expect(result.token).not.toHaveProperty("authorizationCode");
  });

  it("uses a fresh nonce each time", async () => {
    apple.signInAsync.mockResolvedValue(appleCredential(idToken({ email: "a@example.com" })));
    const first = await getProviderToken("apple", BOTH);
    const second = await getProviderToken("apple", BOTH);
    if (first.type !== "token" || second.type !== "token") throw new Error("expected tokens");
    expect(first.token.nonce).not.toBe(second.token.nonce);
  });

  it("is cancelled when the person closes Apple's sheet", async () => {
    apple.signInAsync.mockRejectedValueOnce(coded("ERR_REQUEST_CANCELED"));
    await expect(getProviderToken("apple", BOTH)).resolves.toEqual({ type: "cancelled" });
  });

  it("fails on any other error, and on a credential without an identity token", async () => {
    apple.signInAsync.mockRejectedValueOnce(coded("ERR_REQUEST_FAILED"));
    await expect(getProviderToken("apple", BOTH)).rejects.toMatchObject({ name: "SocialSignInError", provider: "apple", reason: "failed" });
    apple.signInAsync.mockResolvedValueOnce(appleCredential(null));
    await expect(getProviderToken("apple", BOTH)).rejects.toMatchObject({ reason: "no-token" });
  });

  it("reads a token with no email as having none", async () => {
    apple.signInAsync.mockResolvedValueOnce(appleCredential(idToken({ sub: "apple-user" })));
    const result = await getProviderToken("apple", BOTH);
    expect(result).toMatchObject({ type: "token", token: { email: undefined } });
  });

  it("never opens on Android, when the device can't, or when the build doesn't list it", async () => {
    apple.isAvailableAsync.mockResolvedValueOnce(false);
    await expect(getProviderToken("apple", BOTH)).rejects.toMatchObject({ reason: "unavailable" });
    await expect(getProviderToken("apple", { ...BOTH, authProviders: "google" })).rejects.toMatchObject({ reason: "unavailable" });
    jest.replaceProperty(Platform, "OS", "android");
    await expect(getProviderToken("apple", BOTH)).rejects.toMatchObject({ reason: "unavailable" });
    expect(apple.signInAsync).not.toHaveBeenCalled();
  });
});

describe("Google", () => {
  it("configures both client IDs with no offline access, signs out first, then signs in", async () => {
    const token = idToken({ email: "fan@example.com" });
    google.signIn.mockResolvedValueOnce(googleUser(token));
    await expect(getProviderToken("google", BOTH)).resolves.toEqual({
      type: "token",
      token: { provider: "google", idToken: token, email: "fan@example.com" },
    });
    expect(google.configure).toHaveBeenCalledWith({ webClientId: WEB_ID, iosClientId: IOS_ID });
    expect(google.configure.mock.calls[0]?.[0]).not.toHaveProperty("offlineAccess");
    expect(google.signOut.mock.invocationCallOrder[0]).toBeLessThan(google.signIn.mock.invocationCallOrder[0] ?? 0);
    // No Play services check on iOS.
    expect(google.hasPlayServices).not.toHaveBeenCalled();
  });

  it("signs out of Google again after the sign-in, and survives that failing", async () => {
    google.signIn.mockResolvedValueOnce(googleUser(idToken({ email: "fan@example.com" })));
    await getProviderToken("google", BOTH);
    google.signOut.mockClear();
    await endProviderSession("google");
    expect(google.signOut).toHaveBeenCalledTimes(1);
    google.signOut.mockRejectedValueOnce(new Error("boom"));
    await expect(endProviderSession("google")).resolves.toBeUndefined();
    google.signOut.mockClear();
    await endProviderSession("apple");
    expect(google.signOut).not.toHaveBeenCalled();
  });

  it("stops waiting for a Google sign-out that hangs, after PROVIDER_SIGN_OUT_TIMEOUT_MS", async () => {
    google.signIn.mockResolvedValueOnce(googleUser(idToken({ email: "fan@example.com" })));
    await getProviderToken("google", BOTH);
    jest.useFakeTimers();
    try {
      google.signOut.mockImplementationOnce(() => new Promise<null>(() => undefined));
      let done = false;
      const ending = endProviderSession("google").then(() => {
        done = true;
      });
      await jest.advanceTimersByTimeAsync(PROVIDER_SIGN_OUT_TIMEOUT_MS - 1);
      expect(done).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      await ending;
      expect(done).toBe(true);
      expect(PROVIDER_SIGN_OUT_TIMEOUT_MS).toBeLessThanOrEqual(5000);
    } finally {
      jest.useRealTimers();
    }
  });

  it("opens the chooser anyway when the first Google sign-out hangs, after PROVIDER_SIGN_OUT_TIMEOUT_MS", async () => {
    const token = idToken({ email: "fan@example.com" });
    google.signIn.mockResolvedValueOnce(googleUser(token));
    jest.useFakeTimers();
    try {
      google.signOut.mockImplementationOnce(() => new Promise<null>(() => undefined));
      const result = getProviderToken("google", BOTH);
      await jest.advanceTimersByTimeAsync(PROVIDER_SIGN_OUT_TIMEOUT_MS - 1);
      expect(google.signIn).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toEqual({ type: "token", token: { provider: "google", idToken: token, email: "fan@example.com" } });
      expect(google.signIn).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it("is cancelled when the person closes Google's chooser, or a sign-in is already showing", async () => {
    google.signIn.mockResolvedValueOnce({ type: "cancelled", data: null });
    await expect(getProviderToken("google", BOTH)).resolves.toEqual({ type: "cancelled" });
    google.signIn.mockRejectedValueOnce(coded("SIGN_IN_CANCELLED"));
    await expect(getProviderToken("google", BOTH)).resolves.toEqual({ type: "cancelled" });
    google.signIn.mockRejectedValueOnce(coded("IN_PROGRESS"));
    await expect(getProviderToken("google", BOTH)).resolves.toEqual({ type: "cancelled" });
  });

  it("fails on a response without an ID token, and on any other error", async () => {
    google.signIn.mockResolvedValueOnce(googleUser(null));
    await expect(getProviderToken("google", BOTH)).rejects.toMatchObject({ provider: "google", reason: "no-token" });
    google.signIn.mockRejectedValueOnce(coded("DEVELOPER_ERROR"));
    await expect(getProviderToken("google", BOTH)).rejects.toMatchObject({ reason: "failed" });
    google.signIn.mockRejectedValueOnce(new Error("no code"));
    await expect(getProviderToken("google", BOTH)).rejects.toBeInstanceOf(SocialSignInError);
  });

  it("checks Google Play services on Android first", async () => {
    jest.replaceProperty(Platform, "OS", "android");
    google.hasPlayServices.mockResolvedValueOnce(false);
    await expect(getProviderToken("google", BOTH)).rejects.toMatchObject({ reason: "play-services" });
    google.hasPlayServices.mockRejectedValueOnce(coded("PLAY_SERVICES_NOT_AVAILABLE"));
    await expect(getProviderToken("google", BOTH)).rejects.toMatchObject({ reason: "play-services" });
    expect(google.signIn).not.toHaveBeenCalled();
    expect(google.hasPlayServices).toHaveBeenCalledWith({ showPlayServicesUpdateDialog: true });

    google.signIn.mockResolvedValueOnce(googleUser(idToken({ email: "fan@example.com" })));
    await expect(getProviderToken("google", BOTH)).resolves.toMatchObject({ type: "token" });
  });

  it("never opens without both client IDs, or when the build doesn't list it", async () => {
    await expect(getProviderToken("google", { ...BOTH, googleIosClientId: undefined })).rejects.toMatchObject({ reason: "unavailable" });
    await expect(getProviderToken("google", { ...BOTH, authProviders: "apple" })).rejects.toMatchObject({ reason: "unavailable" });
    expect(google.signIn).not.toHaveBeenCalled();
  });

  it("is unavailable when the module can't load (Expo Go, or a build without it), and tries again next time", async () => {
    await jest.isolateModulesAsync(async () => {
      const loader: { loadGoogleSignInModule: jest.Mock } = jest.requireMock("~/auth/google-sign-in-module");
      const fresh: typeof import("~/auth/social-sign-in") = jest.requireActual("~/auth/social-sign-in");
      loader.loadGoogleSignInModule.mockRejectedValueOnce(new Error("TurboModuleRegistry.getEnforcing(...): 'RNGoogleSignin' could not be found."));
      await expect(fresh.getProviderToken("google", BOTH)).rejects.toMatchObject({ provider: "google", reason: "unavailable" });
      expect(google.signIn).not.toHaveBeenCalled();
      // Nothing loaded, so there's nothing to sign out of.
      await expect(fresh.endProviderSession("google")).resolves.toBeUndefined();
      expect(google.signOut).not.toHaveBeenCalled();
      google.signIn.mockResolvedValueOnce(googleUser(idToken({ email: "fan@example.com" })));
      await expect(fresh.getProviderToken("google", BOTH)).resolves.toMatchObject({ type: "token" });
    });
  });

  it("is only ever loaded by the dynamic import, so Expo Go never loads it at launch", () => {
    const src = path.resolve(__dirname, "../src");
    const files = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const full = path.join(dir, name);
        return statSync(full).isDirectory() ? files(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
      });
    // Any import of it: `from "…"`, `import("…")` or `require("…")`.
    const importing = files(src).filter((file) => /(from\s+|import\(|require\()"@react-native-google-signin\//.test(readFileSync(file, "utf8")));
    expect(importing.map((file) => path.relative(src, file))).toEqual([path.join("auth", "google-sign-in-module.ts")]);
    const loader = readFileSync(path.join(src, "auth", "google-sign-in-module.ts"), "utf8");
    // A type, and the one `import()`: never `import … from` or require.
    expect(loader).not.toMatch(/^\s*import\s[^(]*from\s+"@react-native-google-signin/m);
    expect(loader).not.toMatch(/require\(/);
    expect(loader.match(/import\("@react-native-google-signin\/google-signin"\)/g)).toHaveLength(2);
    expect(jest.isMockFunction(loadGoogleSignInModule)).toBe(true);
  });
});

describe("emailClaimOf", () => {
  it("reads a non-empty email claim, UTF-8 included", () => {
    expect(emailClaimOf(idToken({ email: "fan@example.com" }))).toBe("fan@example.com");
    expect(emailClaimOf(idToken({ email: "zoë@example.com" }))).toBe("zoë@example.com");
  });

  it.each([
    ["no email claim", idToken({ sub: "x" })],
    ["an empty email", idToken({ email: "" })],
    ["a blank email", idToken({ email: "  " })],
    ["an email that isn't a string", idToken({ email: true })],
    ["a payload that isn't JSON", "eyJhbGciOiJSUzI1NiJ9.bm90IGpzb24.c2ln"],
    ["a payload that isn't base64url", "a.b*c.d"],
    ["no payload", "abc"],
    ["an empty token", ""],
    ["a JSON payload that isn't an object", `a.${Buffer.from("null").toString("base64url")}.c`],
  ])("finds none in %s", (_case, token) => {
    expect(emailClaimOf(token)).toBeUndefined();
  });
});

describe("socialSignInErrorCopy", () => {
  it.each([
    [new SocialSignInError("apple", "no-email"), "apple", ["apple", "google"], "Apple didn’t share an email for this account. Use Continue with Google instead."],
    [new SocialSignInError("apple", "no-email"), "apple", ["apple"], "Apple didn’t share an email for this account. Use email instead."],
    [new SocialSignInError("google", "no-email"), "google", ["google"], "Google didn’t share an email for this account. Use email instead."],
    [new SocialSignInError("google", "play-services"), "google", [], "Google sign-in needs Google Play services. Update it, or use email."],
    [new SocialSignInError("apple", "unavailable"), "apple", [], "Signing in with Apple isn’t available in this version of the app. Use email instead."],
    [new SocialSignInError("google", "no-token"), "google", [], "Couldn’t sign in with Google. Try again, or use email."],
    [new SocialSignInError("apple", "offline"), "apple", [], "Couldn’t reach Sheltüh. Check your connection, then try again."],
    [new SocialSignInError("apple", "failed"), "apple", [], "Couldn’t sign in with Apple. Try again, or use email."],
    [new AuthRetryableFetchError("Failed to fetch", 0), "google", [], "Couldn’t reach Sheltüh. Check your connection, then try again."],
    [new AuthApiError("Too many", 429, "over_request_rate_limit"), "google", [], "Too many tries in a few minutes. Wait a little, then try again."],
    [new AuthApiError("Banned", 403, "user_banned"), "apple", [], "This account can’t sign in. Contact Sheltüh support."],
    [
      new AuthApiError("Signups not allowed", 422, "signup_disabled"),
      "google",
      [],
      "We’re not taking new accounts right now. If you have one, sign in the way you did before.",
    ],
    [
      new AuthApiError("Unverified email", 422, "provider_email_needs_verification"),
      "google",
      [],
      "Your Google account’s email isn’t verified yet. Verify it with Google, then try again, or use email.",
    ],
    [new AuthApiError("Exists", 422, "email_exists"), "apple", [], "There’s already an account with this email. Sign in with your email and password."],
    [new AuthApiError("Something broke", 500, "unexpected_failure"), "apple", [], "Couldn’t sign in with Apple. Try again, or use email."],
    [new Error("anything"), "google", [], "Couldn’t sign in with Google. Try again, or use email."],
  ] as const)("says %s plainly", (error, provider, offered, message) => {
    expect(socialSignInErrorCopy(error, provider, offered)).toEqual({ message, fields: [] });
  });

  it("never repeats a provider's own words, a token or an email", () => {
    const copy = socialSignInErrorCopy(new AuthApiError("fan@example.com eyJabc.def.ghi", 400, "weird"), "google");
    expect(copy.message).not.toMatch(/fan@example\.com|eyJ/);
  });
});
