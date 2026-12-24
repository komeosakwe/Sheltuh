import {
  AUTH_PROVIDER_NAMES,
  envProblems,
  googleIosUrlScheme,
  googleProjectNumber,
  listedAuthProviders,
  parseApiOrigin,
  parseSupabaseUrl,
  publishableKeyProblem,
  socialSignInEnv,
  socialSignInProblem,
} from "~/config/env";
import { OAUTH_PROVIDERS } from "~/shared";

const GOOD = { apiOrigin: "https://sheltuh.com.au", supabaseUrl: "https://project.supabase.co", supabasePublishableKey: "sb_publishable_abc-DEF_123" };
/** A JWT's shape, built here so no key-like literal sits in the source. */
const jwt = (payload: object) =>
  ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", Buffer.from(JSON.stringify(payload)).toString("base64url"), "c2lnbmF0dXJl"].join(".");

describe("the API origin and the Supabase URL", () => {
  it.each([parseApiOrigin, parseSupabaseUrl])("takes an https origin (%#)", (parse) => {
    expect(parse("https://sheltuh.com.au", false)).toBe("https://sheltuh.com.au");
    expect(parse(" https://sheltuh.com.au/ ", false)).toBe("https://sheltuh.com.au");
  });

  it.each([parseApiOrigin, parseSupabaseUrl])("takes plain http only in a development build, and only to the local network (%#)", (parse) => {
    expect(parse("http://192.168.1.20:3000", true)).toBe("http://192.168.1.20:3000");
    expect(parse("http://localhost:54321", true)).toBe("http://localhost:54321");
    expect(parse("http://192.168.1.20:3000", false)).toBeNull();
    expect(parse("http://sheltuh.com.au", true)).toBeNull();
  });

  it.each([undefined, "", "sheltuh.com.au", "https://sheltuh.com.au/api", "https://u:p@sheltuh.com.au", "https://sheltuh.com.au?x=1", "ftp://x", "javascript:alert(1)"])(
    "refuses %p",
    (value) => {
      expect(parseApiOrigin(value, true)).toBeNull();
      expect(parseSupabaseUrl(value, true)).toBeNull();
    },
  );
});

describe("the publishable key", () => {
  it("takes only an sb_publishable_ key, trimmed", () => {
    expect(publishableKeyProblem("sb_publishable_abc-DEF_123")).toBeNull();
    expect(publishableKeyProblem("  sb_publishable_abc  ")).toBeNull();
  });

  it.each([
    [undefined, /isn’t set/],
    ["", /isn’t set/],
    ["sb_secret_" + "abc", /must be the project’s sb_publishable_ key/],
    ["sb_publishable_", /must be/],
    ["sb_publishable_abc def", /must be/],
    [jwt({ role: "anon" }), /is a JWT/],
    [jwt({ role: "service_role" }), /is a JWT/],
  ])("refuses %p", (key, problem) => {
    expect(publishableKeyProblem(key)).toMatch(problem);
  });
});

describe("the build's env", () => {
  it("names what a build is missing or has wrong", () => {
    expect(envProblems(GOOD, false)).toEqual([]);
    expect(envProblems({ apiOrigin: undefined, supabaseUrl: undefined, supabasePublishableKey: undefined }, false)).toHaveLength(3);
    expect(envProblems({ ...GOOD, supabaseUrl: "http://project.supabase.co" }, false)).toEqual(["EXPO_PUBLIC_SUPABASE_URL isn’t an https address."]);
  });
});

describe("native Google and Apple sign-in's values", () => {
  const WEB_ID = "123456789012-webclient0abc.apps.googleusercontent.com";
  const IOS_ID = "123456789012-iosclient0def.apps.googleusercontent.com";
  const BOTH = { authProviders: "google,apple", googleWebClientId: WEB_ID, googleIosClientId: IOS_ID };

  it("knows the same provider names as the web (lib/auth/oauth-providers.ts)", () => {
    expect([...AUTH_PROVIDER_NAMES]).toEqual([...OAUTH_PROVIDERS]);
  });

  it("are off when unset", () => {
    expect(socialSignInProblem({ authProviders: undefined, googleWebClientId: undefined, googleIosClientId: undefined }, true)).toBeNull();
    expect(Object.keys(socialSignInEnv).sort()).toEqual(["authProviders", "googleIosClientId", "googleWebClientId"]);
  });

  it("reverses the iOS client ID into Google's iOS URL scheme", () => {
    expect(googleIosUrlScheme(IOS_ID)).toBe("com.googleusercontent.apps.123456789012-iosclient0def");
    expect(googleIosUrlScheme(` ${IOS_ID} `)).toBe("com.googleusercontent.apps.123456789012-iosclient0def");
    for (const bad of [undefined, "", "iosclient.apps.googleusercontent.com", `${IOS_ID}.evil.example`, "123-ABC.apps.googleusercontent.com"]) {
      expect(googleIosUrlScheme(bad)).toBeNull();
    }
  });

  it("take both providers, in any order or case, and Apple alone", () => {
    for (const production of [false, true]) {
      expect(socialSignInProblem(BOTH, production)).toBeNull();
      expect(socialSignInProblem({ ...BOTH, authProviders: " Apple , GOOGLE ," }, production)).toBeNull();
      expect(socialSignInProblem({ authProviders: "apple", googleWebClientId: undefined, googleIosClientId: undefined }, production)).toBeNull();
    }
  });

  it("refuse an unknown provider name", () => {
    expect(socialSignInProblem({ ...BOTH, authProviders: "google,apple,facebook" }, false)).toMatch(/lists facebook: only google and apple/);
  });

  it("refuse Google without both client IDs", () => {
    expect(socialSignInProblem({ ...BOTH, googleWebClientId: undefined }, false)).toMatch(/EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID must be set/);
    expect(socialSignInProblem({ ...BOTH, googleIosClientId: " " }, false)).toMatch(/EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must be set/);
  });

  it("refuse a client ID that isn't one, even with Google not listed", () => {
    expect(socialSignInProblem({ ...BOTH, googleWebClientId: "my-web-client" }, false)).toMatch(/EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID must be a Google OAuth client ID/);
    expect(socialSignInProblem({ authProviders: "apple", googleWebClientId: WEB_ID, googleIosClientId: "x.apps.googleusercontent.com" }, false)).toMatch(
      /EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must be a Google OAuth client ID/,
    );
  });

  it("refuse Google without Apple in a production build only (App Store guideline 4.8)", () => {
    expect(socialSignInProblem({ ...BOTH, authProviders: "google" }, false)).toBeNull();
    expect(socialSignInProblem({ ...BOTH, authProviders: "google" }, true)).toMatch(/must offer Apple too/);
  });

  it("list the flag's names trimmed and lower case, and read a client ID's Google project number", () => {
    expect(listedAuthProviders(" Google ,APPLE,, github ")).toEqual(["google", "apple", "github"]);
    expect(listedAuthProviders(undefined)).toEqual([]);
    expect(googleProjectNumber("123456789012-webclient0abc.apps.googleusercontent.com")).toBe("123456789012");
    expect(googleProjectNumber(" 123456789012-webclient0abc.apps.googleusercontent.com ")).toBe("123456789012");
    expect(googleProjectNumber("not-a-client-id")).toBeNull();
    expect(googleProjectNumber(undefined)).toBeNull();
  });
});
