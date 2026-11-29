import { envProblems, parseApiOrigin } from "~/config/env";

describe("the API origin", () => {
  it("takes an https origin, or plain http to this computer or the local network", () => {
    expect(parseApiOrigin("https://sheltuh.com.au")).toBe("https://sheltuh.com.au");
    expect(parseApiOrigin("https://sheltuh.com.au/")).toBe("https://sheltuh.com.au");
    expect(parseApiOrigin("http://192.168.1.20:3000")).toBe("http://192.168.1.20:3000");
    expect(parseApiOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it.each([undefined, "", "sheltuh.com.au", "http://sheltuh.com.au", "https://sheltuh.com.au/api", "https://u:p@sheltuh.com.au", "https://sheltuh.com.au?x=1", "ftp://x"])(
    "refuses %p",
    (value) => {
      expect(parseApiOrigin(value)).toBeNull();
    },
  );

  it("names what a build is missing", () => {
    expect(envProblems({ apiOrigin: "https://sheltuh.com.au", supabaseUrl: "https://p.supabase.co", supabasePublishableKey: "k" })).toEqual([]);
    expect(envProblems({ apiOrigin: undefined, supabaseUrl: undefined, supabasePublishableKey: undefined })).toHaveLength(3);
  });
});
