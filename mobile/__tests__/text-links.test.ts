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

  it("opens only https links", async () => {
    expect(isHttpsLink("https://example.com")).toBe(true);
    expect(isHttpsLink("http://example.com")).toBe(false);
    expect(isHttpsLink("https://")).toBe(false);
    expect(isHttpsLink(undefined)).toBe(false);
    await expect(openInAppBrowser("intent://evil")).rejects.toThrow();
    await expect(openInAppBrowser("https://example.com")).resolves.toBeUndefined();
  });
});
