import { describe, expect, it } from "vitest";
import {
  ALBUM_FAILURE_WORDS,
  AlbumPhotoPrepError,
  albumFailureFrom,
  albumFailureText,
  albumLoadOutcome,
  classifyAlbumError,
  type AlbumAction,
  type AlbumErrorInfo,
} from "@/lib/event-album-failures";

/** The shared classifier (lib/event-album-failures.ts): what each status and code means, and its words, by action. */

const http = (status: number, code?: string, extra: Partial<Extract<AlbumErrorInfo, { type: "http" }>> = {}): AlbumErrorInfo => ({
  type: "http",
  status,
  ...(code ? { code } : {}),
  ...extra,
});
const of = (info: AlbumErrorInfo, action: AlbumAction = "upload") => albumFailureFrom(info, action);
const summary = (info: AlbumErrorInfo, action: AlbumAction = "upload") => {
  const f = of(info, action);
  return [f.kind, f.final, f.stopBatch, albumFailureText(f)];
};

describe("album failures (shared)", () => {
  it("adding: each refusal's kind, whether Try again can help, whether the batch stops, and its words", () => {
    expect(summary(http(400, "unsupported_photo"))).toEqual(["not_photo", true, false, ALBUM_FAILURE_WORDS.notPhoto]);
    expect(summary(http(400, undefined, { fieldErrors: { caption: "No links in captions." } }))).toEqual(["caption", true, false, "No links in captions."]);
    expect(summary(http(403, "no_ticket"))).toEqual(["no_ticket", true, true, ALBUM_FAILURE_WORDS.noTicket]);
    expect(summary(http(403, "suspended"))).toEqual(["suspended", true, true, ALBUM_FAILURE_WORDS.suspended]);
    expect(summary(http(404))).toEqual(["gone", true, true, ALBUM_FAILURE_WORDS.albumGone]);
    expect(summary(http(409, "album_off"))).toEqual(["album_off", true, true, ALBUM_FAILURE_WORDS.albumOff]);
    expect(summary(http(409, "chat_locked"))).toEqual(["chat_locked", true, true, ALBUM_FAILURE_WORDS.chatLocked]);
    expect(summary(http(409, "uploads_closed"))).toEqual(["uploads_closed", true, true, ALBUM_FAILURE_WORDS.closed]);
    expect(summary(http(409, "album_full"))).toEqual(["album_full", true, true, ALBUM_FAILURE_WORDS.full]);
    expect(summary(http(409, "member_full"))).toEqual(["member_full", true, true, ALBUM_FAILURE_WORDS.memberFull]);
    expect(summary(http(409, "upload_not_received"))).toEqual(["upload_not_received", false, false, ALBUM_FAILURE_WORDS.notReceived]);
    expect(summary(http(410, "upload_gone"))).toEqual(["upload_gone", false, false, ALBUM_FAILURE_WORDS.uploadGone]);
    expect(summary(http(413))).toEqual(["too_large", true, false, ALBUM_FAILURE_WORDS.tooLarge]);
    expect(summary(http(429, undefined, { retryAfterMs: 86_400_000 }))).toEqual(["rate_limited", true, true, ALBUM_FAILURE_WORDS.daily]);
    expect(summary(http(503, "album_busy"))).toEqual(["busy", false, true, ALBUM_FAILURE_WORDS.busy]);
    expect(summary(http(503, "album_storage_unavailable"))).toEqual(["storage", false, true, ALBUM_FAILURE_WORDS.storage]);
    expect(summary(http(503, "album_uploads_off"))).toEqual(["unavailable", true, true, ALBUM_FAILURE_WORDS.paused]);
    expect(summary(http(503, "event_album_unavailable"))).toEqual(["unavailable", true, true, ALBUM_FAILURE_WORDS.paused]);
    expect(summary({ type: "offline" })).toEqual(["offline", false, true, ALBUM_FAILURE_WORDS.network]);
    expect(summary({ type: "network" })).toEqual(["unreachable", false, false, ALBUM_FAILURE_WORDS.network]);
    expect(summary({ type: "session" })).toEqual(["session", false, true, ALBUM_FAILURE_WORDS.session]);
    expect(summary({ type: "put", status: 403 })).toEqual(["put_refused", false, false, ALBUM_FAILURE_WORDS.uploadOther]);
    expect(summary({ type: "put", status: 500 })).toEqual(["storage", false, false, ALBUM_FAILURE_WORDS.storage]);
  });

  it("the same status says what fits the action: a 404, a 429, a 409", () => {
    expect(albumFailureText(of(http(404), "read"))).toBe(ALBUM_FAILURE_WORDS.albumGone);
    expect(albumFailureText(of(http(404), "download"))).toBe("This photo isn’t available any more.");
    expect(albumFailureText(of(http(404), "delete"))).toBe("This photo isn’t available any more.");
    expect(albumFailureText(of(http(404), "report"))).toBe("This photo isn’t available any more.");
    expect(of(http(429, undefined, { retryAfterMs: 30_000 }), "read")).toMatchObject({ kind: "rate_limited", final: false, retryAfterMs: 30_000 });
    expect(albumFailureText(of(http(429), "download"))).toBe(ALBUM_FAILURE_WORDS.readLimit);
    expect(albumFailureText(of(http(429), "report"))).toBe(ALBUM_FAILURE_WORDS.reportLimit);
    expect(albumFailureText(of(http(429), "moderate"))).toBe(ALBUM_FAILURE_WORDS.changeLimit);
    expect(of(http(409, "under_review"), "delete")).toMatchObject({ kind: "under_review", final: true });
    expect(albumFailureText(of(http(409, "under_review"), "delete"))).toBe("It’s under review, so it can’t be deleted yet.");
    expect(of(http(409, "hidden_by_sheltuh"), "moderate")).toMatchObject({ kind: "hidden_by_sheltuh", final: true });
    expect(albumFailureText(of(http(409, "chat_locked"), "settings"))).toBe("This chat is paused by Sheltüh.");
    expect(of(http(400, "since_out_of_range"), "read").kind).toBe("since_out_of_range");
  });

  it("cancellations and the device's own preparation failures are read without the platform", () => {
    const never = () => {
      throw new Error("not asked");
    };
    expect(classifyAlbumError(Object.assign(new Error("x"), { name: "AbortError" }), never, "upload").kind).toBe("aborted");
    expect(classifyAlbumError(new AlbumPhotoPrepError("heic"), never, "upload")).toMatchObject({ kind: "heic", final: true });
    expect(classifyAlbumError(new AlbumPhotoPrepError("too_large"), never, "upload")).toMatchObject({ kind: "too_large", final: true });
    expect(classifyAlbumError(new AlbumPhotoPrepError("unreadable"), never, "upload")).toMatchObject({ kind: "not_photo", final: true });
    expect(classifyAlbumError("anything", () => ({ type: "unknown" }), "download")).toMatchObject({ kind: "other", words: "downloadOther" });
  });

  it("a first read's failure, as the album's screens", () => {
    expect(albumLoadOutcome(of({ type: "session" }, "read"))).toEqual({ status: "session" });
    expect(albumLoadOutcome(of(http(404), "read"))).toEqual({ status: "gone", reason: "unavailable" });
    expect(albumLoadOutcome(of(http(403, "suspended"), "read"))).toEqual({ status: "gone", reason: "suspended" });
    expect(albumLoadOutcome(of(http(503, "event_chat_off"), "read"))).toEqual({ status: "gone", reason: "paused" });
    expect(albumLoadOutcome(of({ type: "offline" }, "read"))).toEqual({ status: "error", message: ALBUM_FAILURE_WORDS.offline });
    expect(albumLoadOutcome(of(http(403, undefined, { message: "Confirm your email first." }), "read"))).toEqual({
      status: "error",
      message: "Confirm your email first.",
    });
  });
});
