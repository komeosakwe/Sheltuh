import { afterEach, describe, expect, it, vi } from "vitest";
import { albumFailure } from "@/components/event-album/album-errors";
import { addedByLine, albumNotice, canAdd, noRoomText, photoAlt, pickLimit, tileLabel } from "@/components/event-album/album-words";
import { fitWithin, looksHeic } from "@/components/event-album/shrink-photo";
import { photosLine } from "@/components/event-chat/EventChatLinks";
import { ApiError } from "@/lib/api/client";
import { AlbumPutError } from "@/lib/api/event-album";
import type { EventAlbumSummary, EventChatState, EventPhoto } from "@/lib/api/types";
import { albumFailureText, albumLoadOutcome } from "@/lib/event-album-failures";

const MIA = { chatMemberId: "mia", displayName: "Mia T.", isHost: false };

function photo(over: Partial<EventPhoto> = {}): EventPhoto {
  return {
    photoId: "p1",
    seq: 1,
    width: 2048,
    height: 1365,
    addedAt: "2026-11-14T12:02:00.000Z",
    uploader: MIA,
    fromYou: false,
    thumbUrl: "t",
    fullUrl: "f",
    downloadUrl: "d",
    ...over,
  };
}

function summary(over: Partial<EventAlbumSummary> = {}): EventAlbumSummary {
  return {
    enabled: true,
    locked: false,
    uploadsOpenAt: "2026-11-14T08:00:00.000Z",
    uploadsCloseAt: "2026-11-17T13:00:00.000Z",
    deletesAt: "2027-02-12T13:00:00.000Z",
    photoCount: 48,
    yourPhotoCount: 3,
    uploadsLeft: 27,
    canUpload: true,
    ...over,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("album words", () => {
  it("alt text is the caption, else who took it", () => {
    expect(photoAlt(photo({ caption: " Doors at 8 " }))).toBe("Doors at 8");
    expect(photoAlt(photo())).toBe("Photo by Mia T.");
    expect(photoAlt(photo({ fromYou: true }))).toBe("Photo by you");
  });

  it("a tile is named by its caption or its place, then who added it; a hidden one says so", () => {
    expect(tileLabel(photo({ caption: "Doors" }), 0, 48)).toBe("Doors, added by Mia T.");
    expect(tileLabel(photo(), 11, 48)).toBe("Photo 12 of 48, added by Mia T.");
    expect(tileLabel(photo({ fromYou: true, hidden: true }), 0, 1)).toBe("Photo 1 of 1, added by you, hidden from members");
  });

  it("who added it and when, in the event's zone", () => {
    const now = new Date("2026-11-14T13:00:00.000Z");
    expect(addedByLine(photo(), now, "Australia/Melbourne")).toBe("Added by Mia T. · Sat 14 Nov, 11:02 pm");
  });

  it("the notice says when photos are deleted, and when adding closed", () => {
    expect(albumNotice(summary(), new Date("2026-11-14T13:00:00.000Z"), "Australia/Melbourne")).toBe(
      "For people at this event. Ask before you post someone. Photos are deleted on Sat 13 Feb 2027.",
    );
    expect(albumNotice(summary(), new Date("2026-11-20T13:00:00.000Z"), "Australia/Melbourne")).toBe(
      "Adding photos closed on Wed 18 Nov. Photos are deleted on Sat 13 Feb 2027.",
    );
  });

  it("the picker takes at most 10, and no more than is left; none left says whose cap", () => {
    expect(pickLimit(summary({ uploadsLeft: 27 }))).toBe(10);
    expect(pickLimit(summary({ uploadsLeft: 4 }))).toBe(4);
    expect(noRoomText(summary({ yourPhotoCount: 30, uploadsLeft: 0 }))).toBe("You’ve added 30 photos, the most for one event.");
    expect(noRoomText(summary({ yourPhotoCount: 2, uploadsLeft: 0 }))).toBe("This album is full.");
  });

  it("Add photos needs the uploads flag as well as the server's canUpload", () => {
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM", "");
    expect(canAdd(summary())).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM", "1");
    expect(canAdd(summary())).toBe(true);
    expect(canAdd(summary({ canUpload: false }))).toBe(false);
  });

  it("reads the web's errors through the shared classifier, with the spec's words for adding", () => {
    const code = (status: number, c: string) => new ApiError(status, "x", undefined, { code: c });
    const upload = (err: unknown) => albumFailure(err, "upload");
    const text = (err: unknown) => albumFailureText(upload(err));
    expect(text(code(400, "unsupported_photo"))).toBe("This file isn’t a photo we can use.");
    expect(upload(code(409, "uploads_closed"))).toMatchObject({ words: "closed", final: true, stopBatch: true });
    expect(text(new ApiError(413, "x"))).toBe("Too large to add.");
    expect(upload(code(503, "album_busy"))).toMatchObject({ kind: "busy", final: false, stopBatch: true });
    expect(upload(code(503, "album_uploads_off"))).toMatchObject({ final: true, stopBatch: true });
    expect(text(new ApiError(0, "offline"))).toBe("Couldn’t upload. Check your connection.");
    expect(text(new ApiError(400, "x", { caption: "Captions can't have links." }))).toBe("Captions can't have links.");
    expect(upload(new AlbumPutError(403))).toMatchObject({ kind: "put_refused" });
    expect(upload(new AlbumPutError(0))).toMatchObject({ kind: "unreachable" });
    expect(albumFailure(new ApiError(401, "x"), "read")).toMatchObject({ kind: "session" });
    expect(albumFailureText(albumFailure(code(409, "under_review"), "delete"))).toBe("It’s under review, so it can’t be deleted yet.");
  });

  it("maps load failures to the album's states", () => {
    const load = (err: unknown) => albumLoadOutcome(albumFailure(err, "read"));
    expect(load(new ApiError(401, "x"))).toEqual({ status: "session" });
    expect(load(new ApiError(404, "x"))).toEqual({ status: "gone", reason: "unavailable" });
    expect(load(new ApiError(409, "x", undefined, { code: "album_off" }))).toEqual({ status: "gone", reason: "off" });
    expect(load(new ApiError(503, "x", undefined, { code: "event_album_off" }))).toEqual({ status: "gone", reason: "paused" });
    expect(load(new ApiError(503, "x", undefined, { code: "event_chat_off" }))).toEqual({ status: "gone", reason: "paused" });
    expect(load(new ApiError(429, "x"))).toMatchObject({ status: "error" });
  });

  it("shrinking fits the longest side inside 2048, never enlarging; HEIC is told apart by type or name", () => {
    expect(fitWithin(4032, 3024, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitWithin(3024, 4032, 2048)).toEqual({ width: 1536, height: 2048 });
    expect(fitWithin(800, 600, 2048)).toEqual({ width: 800, height: 600 });
    expect(looksHeic(new File([], "IMG_0001.HEIC", { type: "" }))).toBe(true);
    expect(looksHeic(new File([], "a.jpg", { type: "image/heif" }))).toBe(true);
    expect(looksHeic(new File([], "a.jpg", { type: "image/jpeg" }))).toBe(false);
  });
});

describe("the event page's Photos row", () => {
  function entry(over: Partial<EventChatState> = {}, album: Partial<EventAlbumSummary> | null = {}) {
    const state: EventChatState = {
      eventId: "e1",
      enabled: true,
      locked: false,
      phase: "open",
      opensAt: "2026-11-13T09:00:00.000Z",
      postingClosesAt: "2026-11-15T13:00:00.000Z",
      deletesAt: "2027-02-12T13:00:00.000Z",
      memberCount: 12,
      me: { member: true, isHost: false, canJoin: false, canPost: true, lastReadSeq: 0, unreadCount: 0 },
      ...(album ? { album: summary(album) } : {}),
      ...over,
    };
    return { eventId: "e1", state };
  }
  const now = new Date("2026-11-14T13:00:00.000Z");

  it("members see the count; none yet invites the first; read-only says by when to save them", () => {
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "1");
    expect(photosLine(entry(), "Australia/Melbourne", now)).toBe("48 photos");
    expect(photosLine(entry({}, { photoCount: 0 }), "Australia/Melbourne", now)).toBe("Add the first photos");
    expect(photosLine(entry({ phase: "read_only" }), "Australia/Melbourne", now)).toBe("48 photos · save them by 13 Feb");
  });

  it("no row without the album, with it off (unless host), for someone not in the chat, or with viewing off", () => {
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "1");
    expect(photosLine(entry({}, null), "Australia/Melbourne", now)).toBeNull();
    expect(photosLine(entry({}, { enabled: false }), "Australia/Melbourne", now)).toBeNull();
    const host = entry({}, { enabled: false });
    host.state.me.isHost = true;
    expect(photosLine(host, "Australia/Melbourne", now)).toBe("48 photos");
    const outside = entry();
    outside.state.me.member = false;
    expect(photosLine(outside, "Australia/Melbourne", now)).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_EVENT_ALBUM_VIEWING", "");
    expect(photosLine(entry(), "Australia/Melbourne", now)).toBeNull();
  });
});
