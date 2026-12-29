import { Share } from "react-native";
import { eventShareContent, eventShareMessage, hostShareContent, openShareSheet, shareEvent } from "~/fan/share";
import { adaptPublicEvent } from "~/shared";
import { fakeApi, HOST_ID, publicEvent } from "./fan-fixtures";

const ORIGIN = "https://sheltuh.com.au";
const HERE_AND_NOW = adaptPublicEvent(publicEvent(1, { slug: "here-and-now", title: "Here & Now" }));

describe("sharing", () => {
  it("says the event as the web's ShareButton does: title · date, time · venue", () => {
    expect(eventShareMessage(HERE_AND_NOW)).toBe("Here & Now · Sat 14 Nov, 5:00 pm · Interconnect Studio");
  });

  it("names the zone when the event isn't on Melbourne time", () => {
    const perth = adaptPublicEvent(publicEvent(1, { title: "West", state: "WA", timeZone: "Australia/Perth", startsAt: "2026-11-14T10:00:00.000Z" }));
    expect(eventShareMessage(perth)).toMatch(/^West · Sat 14 Nov, 6:00 pm \S.* · Interconnect Studio$/);
  });

  it("leaves out a venue without a name", () => {
    expect(eventShareMessage({ ...HERE_AND_NOW, venueName: " " })).toBe("Here & Now · Sat 14 Nov, 5:00 pm");
  });

  it("gives iOS the link on its own, and Android the link at the end of the message", () => {
    const message = "Here & Now · Sat 14 Nov, 5:00 pm · Interconnect Studio";
    expect(eventShareContent(HERE_AND_NOW, ORIGIN, "ios")).toEqual({ message, url: "https://sheltuh.com.au/events/here-and-now" });
    expect(eventShareContent(HERE_AND_NOW, ORIGIN, "android")).toEqual({ message: `${message}\nhttps://sheltuh.com.au/events/here-and-now` });
  });

  it("always sends the canonical address: no tracking code, query or trailing slash", () => {
    const content = eventShareContent(HERE_AND_NOW, `${ORIGIN}/`, "ios");
    expect(content).toMatchObject({ url: "https://sheltuh.com.au/events/here-and-now" });
    expect(JSON.stringify(content)).not.toMatch(/[?#]|ref=/);
  });

  it("shares a host's page by the web's organiserPageLink", () => {
    const host = { organiserId: HOST_ID, displayName: "Here & Now Collective" };
    expect(hostShareContent(host, ORIGIN, "ios")).toEqual({
      message: "Here & Now Collective on Sheltüh",
      url: `https://sheltuh.com.au/organisers/${HOST_ID}`,
    });
    expect(hostShareContent(host, ORIGIN, "android")).toEqual({ message: `Here & Now Collective on Sheltüh\nhttps://sheltuh.com.au/organisers/${HOST_ID}` });
  });

  it("opens the system share sheet with that content, says whether it was used, and rejects when it can't", async () => {
    const share = jest.spyOn(Share, "share").mockResolvedValueOnce({ action: "dismissedAction", activityType: undefined });
    await expect(openShareSheet({ message: "m", url: "https://sheltuh.com.au/events/x" })).resolves.toBe(false);
    expect(share).toHaveBeenCalledWith({ message: "m", url: "https://sheltuh.com.au/events/x" });
    share.mockResolvedValueOnce({ action: "sharedAction", activityType: "com.apple.UIKit.activity.Message" });
    await expect(openShareSheet({ message: "m" })).resolves.toBe(true);
    share.mockRejectedValueOnce(new Error("no sheet"));
    await expect(openShareSheet({ message: "m" })).rejects.toThrow("no sheet");
    share.mockRestore();
  });

  describe("an event's Share is counted once the sheet was used", () => {
    afterEach(() => jest.restoreAllMocks());

    it("counts app_share when the sheet says it was used, nothing about who", async () => {
      jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
      const api = fakeApi(() => undefined);
      await shareEvent(api, HERE_AND_NOW, ORIGIN, "ios");
      expect(api.calls).toEqual([
        { path: `/events/${HERE_AND_NOW.id}/shares`, options: { method: "POST", body: { method: "app_share" }, auth: false, noContent: true } },
      ]);
    });

    it("counts nothing when the sheet is dismissed or won't open, or there's no API", async () => {
      const api = fakeApi(() => undefined);
      jest.spyOn(Share, "share").mockResolvedValueOnce({ action: "dismissedAction", activityType: undefined });
      await shareEvent(api, HERE_AND_NOW, ORIGIN, "ios");
      jest.spyOn(Share, "share").mockRejectedValueOnce(new Error("no sheet"));
      await expect(shareEvent(api, HERE_AND_NOW, ORIGIN, "ios")).rejects.toThrow("no sheet");
      expect(api.calls).toEqual([]);
      jest.spyOn(Share, "share").mockResolvedValueOnce({ action: "sharedAction", activityType: undefined });
      await expect(shareEvent(null, HERE_AND_NOW, ORIGIN, "ios")).resolves.toBeUndefined();
    });

    it("never lets a failed count reach the person", async () => {
      jest.spyOn(Share, "share").mockResolvedValue({ action: "sharedAction", activityType: undefined });
      const api = fakeApi(() => {
        throw new Error("offline");
      });
      await expect(shareEvent(api, HERE_AND_NOW, ORIGIN, "ios")).resolves.toBeUndefined();
    });
  });
});
