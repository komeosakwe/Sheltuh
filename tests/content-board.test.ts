import { describe, expect, it } from "vitest";
import { campaignUrl, isCampaignUrl, isPostedUrl, longWhenText, postedUrl, melbourneInputParts, melbourneToIso, monthDays, nextStage, suggestedLinkParts, whenText } from "@/lib/content-board";

/** lib/content-board.ts: the content board's pure rules (docs/architecture-content-board.md). */

describe("campaign links", () => {
  const site = "https://sheltuh.com.au";
  it("takes only the site's own links with source, medium and campaign in analytics' shape", () => {
    expect(isCampaignUrl("", site)).toBe(true);
    expect(isCampaignUrl(`${site}/?utm_source=instagram&utm_medium=post&utm_campaign=summer`, site)).toBe(true);
    expect(isCampaignUrl(`${site}/events/x?utm_source=instagram&utm_medium=post&utm_campaign=summer&utm_content=reel-1`, site)).toBe(true);
    expect(isCampaignUrl(`https://evil.example/?utm_source=a&utm_medium=b&utm_campaign=c`, site)).toBe(false);
    expect(isCampaignUrl(`${site}/?utm_source=a&utm_medium=b`, site)).toBe(false);
    expect(isCampaignUrl(`${site}/?utm_source=A&utm_medium=b&utm_campaign=c`, site)).toBe(false);
    expect(isCampaignUrl(`${site}/?utm_source=a&utm_medium=b&utm_campaign=c&utm_campaign=d`, site)).toBe(false);
    expect(isCampaignUrl(`${site}/?utm_source=a&utm_medium=b&utm_campaign=c&gclid=1`, site)).toBe(false);
    expect(isCampaignUrl("not a url", site)).toBe(false);
    // The home page or an event's page only, and no backslash.
    expect(isCampaignUrl(`${site}/map?utm_source=a&utm_medium=b&utm_campaign=c`, site)).toBe(false);
    expect(isCampaignUrl(`${site}/events/a/b?utm_source=a&utm_medium=b&utm_campaign=c`, site)).toBe(false);
    expect(isCampaignUrl(`${site}/events\\x?utm_source=a&utm_medium=b&utm_campaign=c`, site)).toBe(false);
    // Stored as parsed.
    expect(campaignUrl(`HTTPS://SHELTUH.COM.AU/events/x?utm_source=a&utm_medium=b&utm_campaign=c`, site)).toBe(`${site}/events/x?utm_source=a&utm_medium=b&utm_campaign=c`);
  });

  it("suggests a link's parts from the item and its campaign", () => {
    expect(suggestedLinkParts({ channel: "tiktok", kind: "reel", title: "Lineup Reveal!" }, "Summer Launch")).toEqual({ source: "tiktok", medium: "post", campaign: "summer-launch", content: "lineup-reveal" });
    expect(suggestedLinkParts({ channel: "email", kind: "email", title: "News" }, null)).toMatchObject({ medium: "newsletter", campaign: "news" });
  });
});

it("takes an https posted link only", () => {
  expect(isPostedUrl("https://www.instagram.com/p/abc/")).toBe(true);
  expect(isPostedUrl("")).toBe(true);
  expect(isPostedUrl("http://example.com")).toBe(false);
  expect(isPostedUrl("javascript:alert(1)")).toBe(false);
  expect(isPostedUrl("https://example.com\\@evil.test")).toBe(false);
  expect(postedUrl("https://WWW.Example.com")).toBe("https://www.example.com/");
});

it("moves a stage at a time, stopping at either end", () => {
  expect(nextStage("idea", 1)).toBe("script");
  expect(nextStage("idea", -1)).toBeNull();
  expect(nextStage("posted", 1)).toBeNull();
});

describe("Melbourne time", () => {
  it("shows and takes times in Melbourne, daylight saving included, stored as UTC", () => {
    expect(melbourneToIso("2027-01-30", "18:00")).toBe("2027-01-30T07:00:00.000Z");
    expect(melbourneToIso("2027-06-30", "18:00")).toBe("2027-06-30T08:00:00.000Z");
    expect(melbourneInputParts("2027-01-30T07:00:00.000Z")).toEqual({ date: "2027-01-30", time: "18:00" });
    expect(whenText("2027-01-20T08:30:00.000Z")).toBe("Wed 20 Jan, 7:30 pm");
    expect(longWhenText("2027-01-20T08:30:00.000Z")).toBe("Wednesday 20 January 2027, 7:30 pm");
    expect(() => melbourneToIso("2027-10-03", "02:30")).toThrow(RangeError);
  });

  it("lays a month out in whole weeks, Monday first", () => {
    const days = monthDays("2027-02");
    expect(days[0]).toBe("2027-02-01");
    expect(days.length % 7).toBe(0);
    expect(days.at(-1)).toBe("2027-02-28");
    const jan = monthDays("2027-01");
    expect(jan[0]).toBe("2026-12-28");
    expect(jan.at(-1)).toBe("2027-01-31");
  });
});
