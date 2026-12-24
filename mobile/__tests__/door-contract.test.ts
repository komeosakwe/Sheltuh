import { checkInsPath, checkInTicket, undoCheckIn } from "~/api/check-ins";
import { ApiError, type ApiClient, type RequestOptions } from "~/api/client";
import { MAX_UNDO_REASON_LENGTH, MIN_UNDO_REASON_LENGTH } from "~/door/undo-reason";
import type {
  CheckInInput,
  CheckInOutcome,
  CheckInResult,
  MAX_UNDO_REASON_LENGTH as WebMax,
  MIN_UNDO_REASON_LENGTH as WebMin,
  UndoCheckInInput,
  UndoCheckInResult,
} from "~/shared";

/**
 * The door's contract with the API, compiled against the web's lib/api/types.ts (through ~/shared): tsc fails if
 * the web's types move and the app doesn't. The runtime checks pin the paths and bodies the app sends.
 */

/** True only when A and B are the same type. */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertType = <T extends true>(): T => true as T;

describe("the door's API contract", () => {
  it("is the web's types", () => {
    // The undo bounds are the web's literal values.
    assertType<Equal<typeof MIN_UNDO_REASON_LENGTH, typeof WebMin>>();
    assertType<Equal<typeof MAX_UNDO_REASON_LENGTH, typeof WebMax>>();
    // A scan sends exactly a code and a request id; undo exactly a reason.
    assertType<Equal<CheckInInput, { code: string; requestId: string }>>();
    assertType<Equal<keyof UndoCheckInInput, "reason">>();
    // The six outcomes the door knows how to show.
    assertType<Equal<CheckInOutcome, "admitted" | "already_checked_in" | "invalid" | "not_admissible" | "other_event" | "transferred">>();
    assertType<Equal<ReturnType<typeof checkInTicket>, Promise<CheckInResult>>>();
    assertType<Equal<ReturnType<typeof undoCheckIn>, Promise<UndoCheckInResult>>>();
    expect([MIN_UNDO_REASON_LENGTH, MAX_UNDO_REASON_LENGTH]).toEqual([3, 200]);
  });

  it("posts scans and undos where the API takes them, with only what they need", async () => {
    const calls: [string, RequestOptions | undefined][] = [];
    const api: ApiClient = {
      origin: "https://sheltuh.example",
      assetUrl: () => undefined,
      request: async <T,>(path: string, options?: RequestOptions) => {
        calls.push([path, options]);
        return {} as T;
      },
    };
    const event = "33333333-3333-4333-8333-333333333333";
    const checkIn = "44444444-4444-4444-8444-444444444444";
    await checkInTicket(api, event, { code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" });
    await undoCheckIn(api, event, checkIn, { reason: "Scanned by mistake" });
    expect(calls).toEqual([
      [
        `/organisers/me/events/${event}/check-ins`,
        { method: "POST", body: { code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" }, signal: undefined },
      ],
      [`/organisers/me/events/${event}/check-ins/${checkIn}/undo`, { method: "POST", body: { reason: "Scanned by mistake" }, signal: undefined }],
    ]);
    // Ids that aren't uuids never reach a path: "not found", with no request (as the API would answer).
    await expect(checkInTicket(api, "evt 1", { code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" })).rejects.toMatchObject({ status: 404 });
    await expect(undoCheckIn(api, event, "c/1", { reason: "Scanned by mistake" })).rejects.toMatchObject({ status: 404 });
    expect(() => checkInsPath("../admin")).toThrow(ApiError);
    expect(calls).toHaveLength(2);
    // Far under the API's 1 KB body limit.
    expect(JSON.stringify(calls[0][1]?.body).length).toBeLessThan(1024);
  });
});
