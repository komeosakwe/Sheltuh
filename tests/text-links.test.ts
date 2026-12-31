import { describe, expect, it } from "vitest";
import type { EventChatMessage } from "@/lib/api/types";
import { messageSegments } from "@/lib/event-chat-view";
import { isPlainHost, linkSegments, paragraphSegments, paragraphsOf } from "@/lib/text-links";

describe("linkSegments: a host's https links", () => {
  it("links only https addresses, leaving a sentence's punctuation out", () => {
    expect(linkSegments("See https://example.com/a. Or (https://example.com/b), http://example.com/c and www.example.com")).toEqual([
      { text: "See " },
      { text: "https://example.com/a", href: "https://example.com/a" },
      { text: ". Or (" },
      { text: "https://example.com/b", href: "https://example.com/b" },
      { text: "), http://example.com/c and www.example.com" },
    ]);
  });

  it("drops trailing punctuation: full stops, commas, quotes, ellipses, exclamations", () => {
    for (const tail of [".", ",", ";", ":", "!", "?", "…", "’", "”", "!!", "?)", "."]) {
      const segments = linkSegments(`Book at https://x.example/t${tail}`);
      expect(segments[1]).toEqual({ text: "https://x.example/t", href: "https://x.example/t" });
    }
  });

  it("keeps a bracket the address opened, and never links a bare scheme or another scheme", () => {
    expect(linkSegments("https://en.wikipedia.org/wiki/Fish_(food)")).toEqual([
      { text: "https://en.wikipedia.org/wiki/Fish_(food)", href: "https://en.wikipedia.org/wiki/Fish_(food)" },
    ]);
    expect(linkSegments("Just https:// alone")).toEqual([{ text: "Just https:// alone" }]);
    for (const text of ["javascript:alert(1)", "http://x.example/a", "data:text/html,hi", "HTTPS://X.EXAMPLE/A", "xhttps://x.example/a"]) {
      expect(linkSegments(text)).toEqual([{ text }]);
    }
  });

  it("never links an address with a user name before its host", () => {
    expect(linkSegments("Tickets: https://sheltuh.com.au@evil.example/ today")).toEqual([
      { text: "Tickets: https://sheltuh.com.au@evil.example/ today" },
    ]);
    // An @ after the host (in the query) is only part of the address.
    expect(linkSegments("https://evil.example?to=sheltuh.com.au@x")).toEqual([
      { text: "https://evil.example?to=sheltuh.com.au@x", href: "https://evil.example?to=sheltuh.com.au@x" },
    ]);
  });

  it("links nothing in text with a direction control, and drops the controls from what's shown", () => {
    const spoof = "Tickets: \u202Ehttps://attacker.example/ua.moc.hutlehs//:sptth";
    expect(linkSegments(spoof)).toEqual([{ text: "Tickets: https://attacker.example/ua.moc.hutlehs//:sptth" }]);
    for (const control of ["\u061C", "\u200E", "\u200F", "\u202A", "\u202B", "\u202C", "\u202D", "\u2066", "\u2067", "\u2068", "\u2069"]) {
      const segments = linkSegments(`Book ${control}now at https://x.example/t`);
      expect(segments).toEqual([{ text: "Book now at https://x.example/t" }]);
    }
  });

  it("links only a plain ASCII host: no look-alike letters, IP address, port, backslash or invisible character", () => {
    for (const address of [
      "https://sh\u0435ltuh.com.au/tickets",
      "https://sheltuh.com.au\\@evil.example/",
      "https://evil.example\\sheltuh.com.au",
      "https://192.168.0.1/tickets",
      "https://0x7f000001/",
      "https://[::1]/",
      "https://sheltuh.com.au:8443/tickets",
      "https://sheltuh.com.au\u200B.evil.example/tickets",
      "https://evil.example/\u200Bpath",
      "https://evil.example/a\u0007b",
    ]) {
      expect(linkSegments(`Go to ${address} now`)).toEqual([{ text: `Go to ${address} now` }]);
    }
    expect(isPlainHost("sheltuh.com.au")).toBe(true);
    expect(isPlainHost("10.0.0.1")).toBe(false);
  });

  it("still links an ordinary https address", () => {
    expect(linkSegments("Tickets at https://sheltuh.com.au/e/abc?x=1#top today")).toEqual([
      { text: "Tickets at " },
      { text: "https://sheltuh.com.au/e/abc?x=1#top", href: "https://sheltuh.com.au/e/abc?x=1#top" },
      { text: " today" },
    ]);
  });

  it("trims many unmatched closing brackets quickly", () => {
    const address = `https://x.example/a${")".repeat(50_000)}`;
    const started = Date.now();
    expect(linkSegments(address)[0]).toEqual({ text: "https://x.example/a", href: "https://x.example/a" });
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("paragraphs of a host's formatted text", () => {
  it("parts paragraphs on blank lines and keeps the host's formatting around links", () => {
    expect(paragraphsOf("One\nstill one\n\n\nTwo  \r\n \r\nThree\n")).toEqual(["One\nstill one", "Two", "Three"]);
    expect(paragraphSegments("**Book at https://x.example/t**")).toEqual([
      { text: "Book at ", bold: true, italic: false, underline: false },
      { text: "https://x.example/t", href: "https://x.example/t", bold: true, italic: false, underline: false },
    ]);
    expect(paragraphSegments("See https://x.example/__init__/a now").some((s) => s.href !== undefined)).toBe(false);
  });
});

describe("messageSegments: which chat messages link", () => {
  const message = (isHost: boolean, body: string, hidden?: true): Pick<EventChatMessage, "body" | "sender" | "hidden"> => ({
    body,
    sender: { chatMemberId: isHost ? "host" : "mia", displayName: isHost ? "Here & Now" : "Mia T.", isHost },
    ...(hidden ? { hidden } : {}),
  });

  it("links the host's https addresses", () => {
    expect(messageSegments(message(true, "Set times: https://x.example/times."))).toEqual([
      { text: "Set times: " },
      { text: "https://x.example/times", href: "https://x.example/times" },
      { text: "." },
    ]);
  });

  it("never links a member's text, whatever it holds", () => {
    expect(messageSegments(message(false, "Free tix https://x.example/t"))).toEqual([{ text: "Free tix https://x.example/t" }]);
  });

  it("never links a hidden message, even the host's", () => {
    expect(messageSegments(message(true, "https://x.example/t", true))).toEqual([{ text: "https://x.example/t" }]);
  });
});
