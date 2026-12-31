import { describe, expect, it } from "vitest";
import {
  EVENT_PHOTO_DEFAULT_WIDTH,
  EVENT_PHOTO_WIDTHS,
  eventPhotoSrcSet,
  eventPhotoUrl,
  isEventPhotoUrl,
  parseEventPhotoWidth,
} from "@/lib/event-photo-sizes";

// The sized copies' URL contract (lib/event-photo-sizes.ts), shared by the web and, through
// mobile/shared-modules.json, the native app.

const PHOTO = "/api/events/5b0e1c8a-3f7d-4e2b-9a61-0c8d7e6f5a4b/image?v=1730000000";

describe("event photo sizes", () => {
  it("has the widths the database allows, smallest first, and a default among them", () => {
    expect(EVENT_PHOTO_WIDTHS).toEqual([320, 640, 1280, 1920]);
    expect(EVENT_PHOTO_WIDTHS).toContain(EVENT_PHOTO_DEFAULT_WIDTH);
  });

  it("recognises only an imageUrl exactly as the API gives it out", () => {
    expect(isEventPhotoUrl(PHOTO)).toBe(true);
    for (const url of [
      "/api/events/5b0e1c8a-3f7d-4e2b-9a61-0c8d7e6f5a4b/image",
      `${PHOTO}&w=640`,
      `https://sheltuh.com.au${PHOTO}`,
      "/api/events/evt-e2e-focus/image?v=1",
      "/events/street-market.jpg",
      "blob:http://localhost/1234",
      `${PHOTO}x`,
    ]) {
      expect([url, isEventPhotoUrl(url)]).toEqual([url, false]);
    }
  });

  it("adds &w= to an event photo's URL, and leaves anything else alone", () => {
    expect(eventPhotoUrl(PHOTO, 640)).toBe(`${PHOTO}&w=640`);
    expect(eventPhotoUrl("/events/street-market.jpg", 640)).toBe("/events/street-market.jpg");
    expect(eventPhotoSrcSet(PHOTO)).toBe(
      `${PHOTO}&w=320 320w, ${PHOTO}&w=640 640w, ${PHOTO}&w=1280 1280w, ${PHOTO}&w=1920 1920w`,
    );
    expect(eventPhotoSrcSet("/events/street-market.jpg")).toBeUndefined();
  });

  it("parses only a listed width written as a plain number", () => {
    for (const width of EVENT_PHOTO_WIDTHS) expect(parseEventPhotoWidth(String(width))).toBe(width);
    for (const value of ["", "500", "0640", "640 ", "640px", "6.4e2", "+640", "2048"]) {
      expect([value, parseEventPhotoWidth(value)]).toEqual([value, null]);
    }
  });
});
