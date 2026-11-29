import { envProblems, parseApiOrigin, parseSupabaseUrl, publishableKeyProblem } from "~/config/env";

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
