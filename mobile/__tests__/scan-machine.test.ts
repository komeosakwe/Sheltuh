import { ApiError, RequestAbortedError } from "~/api/client";
import type { AppDoorResult, Sighting } from "~/door/door-result";
import { ScanMachine, toneOf, type ManualOutcome, type OfflineDoorHooks, type ScanDisplay } from "~/door/scan-machine";
import type { CheckInResult, DoorScan } from "~/shared";
import { admitted, advance, countingIds, deferred, NOW, TICKET, useDoorClock } from "./door-fixtures";

/**
 * The door's scan rules, ported case for case from the web's tests/CheckInScanner.test.tsx ("decoding") and
 * tests/CheckInPage.test.tsx ("outcomes", "fail closed", "unresolved scans keep their request id", "timing"), so
 * the phone decides exactly as the web does; then the Offline door's staff override.
 */

type Send = jest.Mock<Promise<CheckInResult>, [DoorScan, AbortSignal]>;

let send: Send;
let shown: AppDoorResult[];
let answers: CheckInResult[];
let machine: ScanMachine;

function makeMachine(offline?: OfflineDoorHooks) {
  machine = new ScanMachine({
    send: (scan, signal) => send(scan, signal),
    newRequestId: countingIds(),
    onResultShown: (result) => shown.push(result),
    onServerResult: (_scan, result) => answers.push(result),
    offline,
  });
  return machine;
}

beforeEach(() => {
  useDoorClock();
  send = jest.fn();
  shown = [];
  answers = [];
  makeMachine();
});
afterEach(() => {
  machine.dispose();
  jest.useRealTimers();
});

const display = (): ScanDisplay => machine.getSnapshot().display;
const result = (): AppDoorResult | null => {
  const d = display();
  return d.kind === "result" ? d.result : null;
};
/** "admit" | "refuse" | "hold", or null with no panel (the web's data-result). */
const tone = () => {
  const r = result();
  return r ? toneOf(r) : null;
};
const requestIdOf = (call: number) => send.mock.calls[call][0].requestId;

/** A decode from the camera, then let its request settle. */
async function show(raw: string) {
  machine.submitDecoded(raw);
  await advance();
}

/** Types a code and lets its request settle; the field's outcome once known (undefined while still in flight). */
async function type(code: string): Promise<ManualOutcome | undefined> {
  let outcome: ManualOutcome | undefined;
  void machine.submitManual(code).then((value) => {
    outcome = value;
  });
  await advance();
  return outcome;
}

describe("decoding (the web's CheckInScanner cases)", () => {
  it("checks in a Sheltüh QR with a fresh request id", async () => {
    send.mockResolvedValue(admitted);
    await show("SH1:7KQM-2HXD");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({ code: "7KQM-2HXD", requestId: "00000000-0000-4000-8000-000000000001" });
    expect(tone()).toBe("admit");
  });

  it("a QR that isn't a Sheltüh ticket: refused locally, nothing sent", async () => {
    await show("https://example.com/menu");
    expect(send).not.toHaveBeenCalled();
    expect(result()).toEqual({ kind: "foreign" });
    expect(tone()).toBe("refuse");
    expect(shown).toEqual([{ kind: "foreign" }]);
  });

  it("the same code is ignored for 3s after its result, then scans again (Already checked in, on this device)", async () => {
    send.mockResolvedValueOnce(admitted);
    await show("SH1:7KQM-2HXD");
    expect(send).toHaveBeenCalledTimes(1);
    // Still in front of the camera: ignored, even after Let in returns to the viewfinder (2.5s).
    for (let t = 0; t < 2800; t += 125) {
      machine.submitDecoded("SH1:7KQM-2HXD");
      await advance(125);
    }
    expect(send).toHaveBeenCalledTimes(1);
    send.mockResolvedValueOnce({ outcome: "already_checked_in", ticket: TICKET, checkedInAt: new Date().toISOString() });
    await advance(200);
    await show("SH1:7KQM-2HXD");
    expect(send).toHaveBeenCalledTimes(2);
    expect(requestIdOf(1)).not.toBe(requestIdOf(0));
    const r = result();
    expect(r?.kind === "server" && r.ownAgoMs !== null && Math.round(r.ownAgoMs / 1000)).toBe(3);
  });

  it("one request at a time: decodes while it's in flight are ignored", async () => {
    const pending = deferred<CheckInResult>();
    send.mockReturnValue(pending.promise);
    await show("SH1:7KQM-2HXD");
    await show("SH1:ABCD-EFGH");
    await show("https://example.com");
    expect(send).toHaveBeenCalledTimes(1);
    expect(tone()).toBeNull();
    expect(machine.acceptingDecodes).toBe(false);
    pending.resolve(admitted);
    await advance();
    expect(tone()).toBe("admit");
  });

  it("Don't let in holds 2s against a different code, then takes it", async () => {
    send.mockResolvedValueOnce({ outcome: "invalid" }).mockResolvedValueOnce(admitted);
    await show("SH1:7KQM-2HXD");
    expect(tone()).toBe("refuse");
    await advance(1500);
    await show("SH1:ABCD-EFGH");
    expect(send).toHaveBeenCalledTimes(1);
    await advance(500);
    await show("SH1:ABCD-EFGH");
    expect(send).toHaveBeenCalledTimes(2);
    expect(tone()).toBe("admit");
  });

  it("Let in holds 1s against a different code", async () => {
    send.mockResolvedValue(admitted);
    await show("SH1:7KQM-2HXD");
    await advance(500);
    await show("SH1:ABCD-EFGH");
    expect(send).toHaveBeenCalledTimes(1);
    await advance(500);
    await show("SH1:ABCD-EFGH");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("Not verified ignores the camera until it's resolved, so the person in front isn't lost", async () => {
    send.mockRejectedValueOnce(new ApiError(0, "x"));
    await show("SH1:7KQM-2HXD");
    expect(tone()).toBe("hold");
    expect(machine.acceptingDecodes).toBe(false);
    await advance(10_000);
    await show("SH1:ABCD-EFGH");
    expect(send).toHaveBeenCalledTimes(1);
    expect(tone()).toBe("hold");
    machine.dismiss();
    send.mockResolvedValueOnce(admitted);
    await show("SH1:ABCD-EFGH");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("the same code back in front of the camera after Scan another resends the unresolved scan's request id", async () => {
    send.mockRejectedValueOnce(new ApiError(0, "x"));
    await show("SH1:7KQM-2HXD");
    expect(tone()).toBe("hold");
    await advance(5000);
    machine.dismiss();
    send.mockResolvedValueOnce(admitted);
    await show("SH1:7KQM-2HXD");
    expect(send).toHaveBeenCalledTimes(2);
    expect(requestIdOf(1)).toBe(requestIdOf(0));
    expect(tone()).toBe("admit");
  });
});

describe("outcomes (the web's CheckInPage cases)", () => {
  it("admitted: Let in, counted as a server answer, and the typed code clears", async () => {
    send.mockResolvedValue(admitted);
    expect(await type("7KQM-2HXD")).toBe("verified");
    expect(result()).toEqual({ kind: "server", scan: { code: "7KQM-2HXD", requestId: requestIdOf(0) }, result: admitted, ownAgoMs: null });
    expect(answers).toEqual([admitted]);
    expect(shown).toHaveLength(1);
  });

  it.each<[string, CheckInResult]>([
    ["already checked in", { outcome: "already_checked_in", ticket: TICKET, checkedInAt: NOW.toISOString() }],
    ["void", { outcome: "not_admissible", ticket: TICKET }],
    ["sent to someone else", { outcome: "transferred", ticket: TICKET }],
    ["wrong event", { outcome: "other_event", ticket: TICKET, otherEventTitle: "Late Show" }],
    ["invalid", { outcome: "invalid" }],
  ])("%s: Don't let in, and the field clears", async (_label, answer) => {
    send.mockResolvedValue(answer);
    expect(await type("7KQM-2HXD")).toBe("verified");
    expect(tone()).toBe("refuse");
    expect(answers).toEqual([answer]);
  });

  it("already checked in by this device a moment ago: says how long ago", async () => {
    send.mockResolvedValueOnce(admitted);
    await type("7KQM-2HXD");
    await advance(4000);
    send.mockResolvedValueOnce({ outcome: "already_checked_in", ticket: TICKET, checkedInAt: NOW.toISOString() });
    await type("7KQM-2HXD");
    const r = result();
    expect(r?.kind === "server" && r.ownAgoMs).toBe(4000);
  });

  it.each<[string, ApiError, string]>([
    ["network", new ApiError(0, "x"), "network"],
    ["429", new ApiError(429, "x"), "rate-limited"],
    ["5xx", new ApiError(502, "x"), "server"],
    ["409", new ApiError(409, "x"), "server"],
    ["400", new ApiError(400, "x"), "unsendable"],
    ["413", new ApiError(413, "x"), "unsendable"],
    ["401", new ApiError(401, "x"), "signed-out"],
    ["403", new ApiError(403, "x"), "no-access"],
    ["404", new ApiError(404, "x"), "no-access"],
  ])("%s: Not verified, nothing marked, and the field keeps the code", async (_label, error, reason) => {
    send.mockRejectedValue(error);
    expect(await type("7KQM-2HXD")).toBe("unverified");
    expect(tone()).toBe("hold");
    expect(result()).toMatchObject({ kind: "unverified", reason });
    expect(answers).toEqual([]);
  });

  it("a thrown non-ApiError reads as couldn't reach Sheltüh", async () => {
    send.mockRejectedValue(new TypeError("Network request failed"));
    await type("7KQM-2HXD");
    expect(result()).toMatchObject({ kind: "unverified", reason: "network" });
  });
});

describe("fail closed", () => {
  it("an outcome this build doesn't know: Not verified, never Let in, kept until dismissed", async () => {
    send.mockResolvedValue({ ...admitted, outcome: "admitted_vip" } as unknown as CheckInResult);
    expect(await type("7KQM-2HXD")).toBe("unverified");
    expect(tone()).toBe("hold");
    expect(machine.acceptingDecodes).toBe(false);
    await advance(30_000);
    expect(tone()).toBe("hold");
    // It isn't resolved either: the same code again within the minute replays the same request.
    machine.dismiss();
    send.mockResolvedValue(admitted);
    await type("7KQM-2HXD");
    expect(requestIdOf(1)).toBe(requestIdOf(0));
  });
});

describe("unresolved scans keep their request id", () => {
  it("a timed-out scan dismissed with Scan another, then scanned again, resends its request id (no wrongful red)", async () => {
    send.mockImplementationOnce(() => new Promise(() => undefined));
    await type("7KQM-2HXD");
    await advance(8000);
    expect(tone()).toBe("hold");
    machine.dismiss();
    send.mockResolvedValueOnce(admitted);
    await type("7KQM-2HXD");
    expect(requestIdOf(1)).toBe(requestIdOf(0));
    expect(tone()).toBe("admit");
  });

  it("a definite answer clears it: the next scan of that code is a new request", async () => {
    send.mockRejectedValueOnce(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    machine.dismiss();
    send.mockResolvedValueOnce(admitted);
    await type("7KQM-2HXD");
    expect(requestIdOf(1)).toBe(requestIdOf(0));
    await advance(5000);
    send.mockResolvedValueOnce({ ...admitted, outcome: "already_checked_in" });
    await type("7KQM-2HXD");
    expect(requestIdOf(2)).not.toBe(requestIdOf(0));
  });

  it("only for the same code, and only for a minute", async () => {
    send.mockRejectedValue(new ApiError(503, "x"));
    await type("7KQM-2HXD");
    machine.dismiss();
    await type("ABCD-EFGH");
    expect(requestIdOf(1)).not.toBe(requestIdOf(0));
    machine.dismiss();
    await advance(60_000);
    await type("7KQM-2HXD");
    expect(requestIdOf(2)).not.toBe(requestIdOf(0));
    expect(requestIdOf(2)).not.toBe(requestIdOf(1));
  });
});

describe("timing", () => {
  it("shows Checking… only after 250ms", async () => {
    const pending = deferred<CheckInResult>();
    send.mockReturnValue(pending.promise);
    await type("7KQM-2HXD");
    expect(display()).toEqual({ kind: "checking", code: "7KQM-2HXD", showText: false });
    await advance(249);
    expect(display()).toMatchObject({ showText: false });
    await advance(1);
    expect(display()).toEqual({ kind: "checking", code: "7KQM-2HXD", showText: true });
    pending.resolve(admitted);
    await advance();
    expect(tone()).toBe("admit");
  });

  it("a fast answer never shows Checking…", async () => {
    const seen: ScanDisplay[] = [];
    machine.subscribe(() => seen.push(machine.getSnapshot().display));
    send.mockResolvedValue(admitted);
    await type("7KQM-2HXD");
    await advance(300);
    expect(seen.some((d) => d.kind === "checking" && d.showText)).toBe(false);
  });

  it("one request at a time: a second submit while one is in flight sends nothing", async () => {
    const pending = deferred<CheckInResult>();
    send.mockReturnValue(pending.promise);
    await type("7KQM-2HXD");
    expect(await type("ABCD-EFGH")).toBe("ignored");
    expect(send).toHaveBeenCalledTimes(1);
    pending.resolve(admitted);
    await advance();
  });

  it("aborts at 8 seconds: Not verified, and Retry resends the same request id", async () => {
    send.mockImplementation(() => new Promise(() => undefined));
    await type("7KQM-2HXD");
    const signal = send.mock.calls[0][1];
    await advance(7999);
    expect(signal.aborted).toBe(false);
    expect(tone()).toBeNull();
    await advance(1);
    expect(signal.aborted).toBe(true);
    expect(result()).toMatchObject({ kind: "unverified", reason: "network" });

    const retried = deferred<CheckInResult>();
    send.mockReturnValue(retried.promise);
    machine.retry();
    await advance();
    // The panel stays while retrying.
    expect(display()).toMatchObject({ kind: "result", retrying: true });
    expect(send).toHaveBeenCalledTimes(2);
    expect(requestIdOf(1)).toBe(requestIdOf(0));
    // A lost response's retry says admitted: the normal Let-in panel.
    retried.resolve(admitted);
    await advance();
    expect(tone()).toBe("admit");
  });

  it("typing the Not-verified code again retries it (same request id); a different code is a new scan", async () => {
    send.mockRejectedValueOnce(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    send.mockRejectedValueOnce(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    expect(requestIdOf(1)).toBe(requestIdOf(0));
    send.mockResolvedValueOnce(admitted);
    await type("ABCD-EFGH");
    expect(requestIdOf(2)).not.toBe(requestIdOf(0));
  });

  it("Not verified stays until resolved; Scan another clears it", async () => {
    send.mockRejectedValue(new ApiError(503, "x"));
    await type("7KQM-2HXD");
    await advance(60_000);
    expect(tone()).toBe("hold");
    machine.dismiss();
    expect(display()).toEqual({ kind: "none" });
  });

  it("Let in returns to the viewfinder after 2.5s", async () => {
    send.mockResolvedValue(admitted);
    await type("7KQM-2HXD");
    await advance(2499);
    expect(tone()).toBe("admit");
    await advance(1);
    expect(display()).toEqual({ kind: "none" });
  });

  it("Don't let in returns after 10s, waits while paused, and Scan next returns at once", async () => {
    send.mockResolvedValue({ outcome: "invalid" });
    await type("7KQM-2HXD");
    await advance(5000);
    machine.setPaused(true);
    await advance(20_000);
    expect(tone()).toBe("refuse");
    machine.setPaused(false);
    await advance(4999);
    expect(tone()).toBe("refuse");
    await advance(1);
    expect(display()).toEqual({ kind: "none" });

    await type("7KQM-2HXD");
    machine.dismiss();
    expect(display()).toEqual({ kind: "none" });
  });

  it("dismissing a panel by id leaves a newer scan's panel showing", async () => {
    send.mockResolvedValueOnce({ outcome: "already_checked_in", ticket: TICKET, checkedInAt: NOW.toISOString(), checkInId: "c1" });
    await type("7KQM-2HXD");
    const first = display();
    send.mockResolvedValueOnce(admitted);
    await type("ABCD-EFGH");
    machine.dismiss(first.kind === "result" ? first.id : -1);
    expect(tone()).toBe("admit");
  });

  it("no panel changes faster than once a second (WCAG 2.3.1): two greens are a second apart, with the viewfinder between", async () => {
    send.mockResolvedValue(admitted);
    const changes: { at: number; kind: string }[] = [];
    machine.subscribe(() => {
      const d = machine.getSnapshot().display;
      const last = changes[changes.length - 1];
      const kind = d.kind === "result" ? `result:${d.id}` : d.kind;
      if (!last || last.kind !== kind) changes.push({ at: Date.now(), kind });
    });
    for (const code of ["SH1:7KQM-2HXD", "SH1:ABCD-EFGH", "SH1:WXYZ-2345", "SH1:MNPQ-6789"]) {
      for (let t = 0; t < 1000; t += 125) {
        machine.submitDecoded(code);
        await advance(125);
      }
    }
    const results = changes.filter((c) => c.kind.startsWith("result"));
    expect(results.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < results.length; i += 1) expect(results[i].at - results[i - 1].at).toBeGreaterThanOrEqual(1000);
    // Each new result came after the panel had left (checking or none in between).
    for (let i = 1; i < changes.length; i += 1) {
      if (changes[i].kind.startsWith("result")) expect(changes[i - 1].kind.startsWith("result")).toBe(false);
    }
  });
});

describe("the Offline door (staff override)", () => {
  let sightings: Map<string, Sighting>;
  let enabled: boolean;
  let room: boolean;
  let enqueue: jest.Mock<Promise<boolean>, [DoorScan, number]>;

  beforeEach(() => {
    sightings = new Map();
    enabled = true;
    room = true;
    enqueue = jest.fn<Promise<boolean>, [DoorScan, number]>(async () => true);
    machine.dispose();
    makeMachine({
      enabled: () => enabled,
      sighting: (code) => sightings.get(code) ?? null,
      hasRoom: () => room,
      enqueue: (scan, at) => enqueue(scan, at),
    });
  });

  it("switch off: an unreachable server is plain Not verified", async () => {
    enabled = false;
    send.mockRejectedValue(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    expect(result()).toMatchObject({ kind: "unverified", reason: "network" });
  });

  it.each([new ApiError(0, "x"), new ApiError(503, "x"), new ApiError(500, "x"), new TypeError("Network request failed")])(
    "unreachable (%p): amber Offline, staff choose; nothing is green",
    async (error) => {
      send.mockRejectedValue(error);
      await type("7KQM-2HXD");
      expect(result()).toMatchObject({ kind: "offline", problem: null });
      expect(tone()).toBe("hold");
      expect(machine.acceptingDecodes).toBe(false);
    },
  );

  it.each([401, 403, 404, 409, 429, 400])("an answer (%i) is never offered the override", async (status) => {
    send.mockRejectedValue(new ApiError(status, "x"));
    await type("7KQM-2HXD");
    expect(result()?.kind).toBe("unverified");
  });

  it.each([
    [false, "unverified"],
    [true, "offline"],
  ])("timed out still renewing the sign-in (Offline door on: %s): the reason is the sign-in, not Sheltüh", async (on, kind) => {
    enabled = on;
    // As the API client does: it stops with the signal, saying it never got the token.
    send.mockImplementation((_scan, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new RequestAbortedError(true)))));
    await type("7KQM-2HXD");
    await advance(8000);
    expect(result()).toMatchObject({ kind, reason: "sign-in-expired" });
  });

  it("the timeout counts as unreachable", async () => {
    send.mockImplementation(() => new Promise(() => undefined));
    await type("7KQM-2HXD");
    await advance(8000);
    expect(result()?.kind).toBe("offline");
  });

  it("Let in, check later: queued with the not-verified scan's request id, shown in amber, and back after 2.5s", async () => {
    send.mockRejectedValue(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    const scan = { code: "7KQM-2HXD", requestId: requestIdOf(0) };
    await machine.letInOffline();
    expect(enqueue).toHaveBeenCalledWith(scan, NOW.getTime());
    expect(result()).toEqual({ kind: "queued", scan });
    expect(tone()).toBe("hold");
    expect(shown.map((r) => r.kind)).toEqual(["offline", "queued"]);
    await advance(2500);
    expect(display()).toEqual({ kind: "none" });
  });

  it("Don't let in: back to the viewfinder, nothing queued, and a rescan within a minute reuses the request id", async () => {
    send.mockRejectedValue(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    machine.dismiss();
    expect(enqueue).not.toHaveBeenCalled();
    expect(display()).toEqual({ kind: "none" });
    await type("7KQM-2HXD");
    expect(requestIdOf(1)).toBe(requestIdOf(0));
  });

  it("a code this phone admitted, let in or refused: refused offline with no override", async () => {
    sightings.set("7KQM-2HXD", { how: "admitted", at: NOW.getTime() - 60_000, pending: false });
    send.mockRejectedValue(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    expect(result()).toMatchObject({ kind: "seen-here", sighting: { how: "admitted" } });
    expect(tone()).toBe("refuse");
    await machine.letInOffline();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("online, the server's answer wins over the guard", async () => {
    sightings.set("7KQM-2HXD", { how: "refused", at: NOW.getTime() - 60_000, pending: false });
    send.mockResolvedValue(admitted);
    await type("7KQM-2HXD");
    expect(tone()).toBe("admit");
  });

  it("a let-in that hasn't synced is refused before any request, even online and with the switch off", async () => {
    enabled = false;
    sightings.set("7KQM-2HXD", { how: "queued", at: NOW.getTime() - 60_000, pending: true });
    await show("SH1:7KQM-2HXD");
    expect(send).not.toHaveBeenCalled();
    expect(result()).toMatchObject({ kind: "seen-here", sighting: { how: "queued", pending: true } });
    machine.dismiss();
    await advance(3000);
    expect(await type("7KQM-2HXD")).toBe("unverified");
    expect(send).not.toHaveBeenCalled();
  });

  it("full (2,000 waiting): no let-in, and it says why", async () => {
    room = false;
    send.mockRejectedValue(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    expect(result()).toMatchObject({ kind: "offline", problem: "full" });
    await machine.letInOffline();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("a store that fills up as the let-in is saved: no let-in, and the panel says it's full", async () => {
    enqueue.mockResolvedValue(false);
    send.mockRejectedValue(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    await machine.letInOffline();
    expect(result()).toMatchObject({ kind: "offline", problem: "full" });
    expect(machine.getSnapshot().inFlight).toBe(false);
  });

  it("a let-in that couldn't be saved isn't a let-in: the panel says so and stays", async () => {
    enqueue.mockRejectedValue(new Error("disk full"));
    send.mockRejectedValue(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    await machine.letInOffline();
    expect(result()).toMatchObject({ kind: "offline", problem: "save-failed" });
    await advance(60_000);
    expect(result()?.kind).toBe("offline");
  });

  it("Retry on the offline panel resends the same request id, and a lost admission shows Let in", async () => {
    send.mockRejectedValueOnce(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    expect(result()?.kind).toBe("offline");
    const retried = deferred<CheckInResult>();
    send.mockReturnValueOnce(retried.promise);
    machine.retry();
    await advance();
    expect(display()).toMatchObject({ kind: "result", retrying: true, result: { kind: "offline" } });
    expect(requestIdOf(1)).toBe(requestIdOf(0));
    retried.resolve(admitted);
    await advance();
    expect(tone()).toBe("admit");
  });

  it("retyping the offline panel's code retries it with the same request id", async () => {
    send.mockRejectedValueOnce(new ApiError(0, "x"));
    await type("7KQM-2HXD");
    send.mockResolvedValueOnce(admitted);
    await type("7KQM-2HXD");
    expect(requestIdOf(1)).toBe(requestIdOf(0));
    expect(tone()).toBe("admit");
  });
});
