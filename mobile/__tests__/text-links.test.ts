import { isHttpsLink, openInAppBrowser } from "~/fan/open-link";
import { linkSegments, paragraphSegments, paragraphsOf } from "~/fan/text-links";

jest.mock("expo-web-browser", () => ({ openBrowserAsync: jest.fn(async () => ({ type: "dismiss" })) }));

describe("a host's text", () => {
  it("links only https addresses, leaving a sentence's punctuation out", () => {
    expect(linkSegments("See https://example.com/a. Or (https://example.com/b), http://example.com/c and www.example.com")).toEqual([
      { text: "See " },
      { text: "https://example.com/a", href: "https://example.com/a" },
      { text: ". Or (" },
      { text: "https://example.com/b", href: "https://example.com/b" },
      { text: "), http://example.com/c and www.example.com" },
    ]);
  });

  it("keeps a bracket the address opened, and never links a bare scheme", () => {
    expect(linkSegments("https://en.wikipedia.org/wiki/Fish_(food)")).toEqual([
      { text: "https://en.wikipedia.org/wiki/Fish_(food)", href: "https://en.wikipedia.org/wiki/Fish_(food)" },
    ]);
    expect(linkSegments("Just https:// alone")).toEqual([{ text: "Just https:// alone" }]);
    expect(linkSegments("javascript:alert(1)")).toEqual([{ text: "javascript:alert(1)" }]);
  });

  it("parts paragraphs on blank lines and keeps single line breaks", () => {
    expect(paragraphsOf("One\nstill one\n\n\nTwo  \r\n \r\nThree\n")).toEqual(["One\nstill one", "Two", "Three"]);
    expect(paragraphsOf("  \n\n ")).toEqual([]);
  });

  it("keeps the host's formatting around links", () => {
    expect(paragraphSegments("**Book at https://x.example/t**")).toEqual([
      { text: "Book at ", bold: true, italic: false, underline: false },
      { text: "https://x.example/t", href: "https://x.example/t", bold: true, italic: false, underline: false },
    ]);
  });

  it("never links an address that formatting markers split, inside or around it", () => {
    for (const paragraph of ["See https://x.example/__init__/a now", "See https://x.example/*star*/ now"]) {
      const segments = paragraphSegments(paragraph);
      expect(segments.some((segment) => segment.href !== undefined)).toBe(false);
    }
    expect(paragraphSegments("__x__https://x.example/a").some((segment) => segment.href !== undefined)).toBe(false);
    // Formatting that wraps the whole address still links it.
    expect(paragraphSegments("*https://x.example/a*")).toEqual([
      { text: "https://x.example/a", href: "https://x.example/a", bold: false, italic: true, underline: false },
    ]);
  });

  it("leaves an ellipsis out, and links only https at the start of a word, in lower case", () => {
    expect(linkSegments("More at https://x.example/a…")).toEqual([
      { text: "More at " },
      { text: "https://x.example/a", href: "https://x.example/a" },
      { text: "…" },
    ]);
    expect(linkSegments("xhttps://x.example/a")).toEqual([{ text: "xhttps://x.example/a" }]);
    expect(linkSegments("HTTPS://X.EXAMPLE/A")).toEqual([{ text: "HTTPS://X.EXAMPLE/A" }]);
    expect(linkSegments("(https://x.example/a)")).toEqual([
      { text: "(" },
      { text: "https://x.example/a", href: "https://x.example/a" },
      { text: ")" },
    ]);
  });

  it("never links an address with a user name before its host", () => {
    expect(linkSegments("Tickets: https://sheltuh.com.au@evil.example/ today")).toEqual([
      { text: "Tickets: https://sheltuh.com.au@evil.example/ today" },
    ]);
    expect(linkSegments("https://evil.example?to=sheltuh.com.au@x")).toEqual([
      { text: "https://evil.example?to=sheltuh.com.au@x", href: "https://evil.example?to=sheltuh.com.au@x" },
    ]);
  });

  it("opens only https links", async () => {
    expect(isHttpsLink("https://example.com")).toBe(true);
    expect(isHttpsLink("http://example.com")).toBe(false);
    expect(isHttpsLink("https://")).toBe(false);
    expect(isHttpsLink(undefined)).toBe(false);
    await expect(openInAppBrowser("intent://evil")).rejects.toThrow();
    await expect(openInAppBrowser("https://example.com")).resolves.toBeUndefined();
  });
});
