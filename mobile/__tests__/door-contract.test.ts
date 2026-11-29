import { checkInsPath, checkInTicket, undoCheckIn } from "~/api/check-ins";
import type { ApiClient, RequestOptions } from "~/api/client";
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
    await checkInTicket(api, "evt 1", { code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" });
    await undoCheckIn(api, "evt 1", "c/1", { reason: "Scanned by mistake" });
    expect(checkInsPath("evt 1")).toBe("/organisers/me/events/evt%201/check-ins");
    expect(calls).toEqual([
      [
        "/organisers/me/events/evt%201/check-ins",
        { method: "POST", body: { code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" }, signal: undefined },
      ],
      ["/organisers/me/events/evt%201/check-ins/c%2F1/undo", { method: "POST", body: { reason: "Scanned by mistake" }, signal: undefined }],
    ]);
    // Far under the API's 1 KB body limit.
    expect(JSON.stringify(calls[0][1]?.body).length).toBeLessThan(1024);
  });
});
