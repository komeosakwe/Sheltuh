/**
 * The door scanner's scan rules: a pure port of the web's useDoorScan (components/check-in/useDoorScan.ts;
 * docs/design/check-in.md §5.A4), with no React and no native module, so it's tested as the web's is.
 *
 * - One request at a time, aborted after 8 s (Not verified). "Checking…" shows only after 250 ms.
 * - Let in holds 1 s and returns after 2.5 s; Don't let in holds 2 s and returns after 10 s; Not verified holds
 *   (camera decodes ignored) until it's resolved. The return waits while paused. With these holds no panel can
 *   change more than once a second (WCAG 2.3.1).
 * - The same code decoded within 3 s of its result is ignored.
 * - A scan that ends without a definite answer keeps its request id for 60 s (the shared UnresolvedScans), so a
 *   rescan or retype replays the server's original answer; Retry resends it.
 * - Any error, and any outcome this build doesn't know, fails closed: Not verified, never Let in.
 *
 * The Offline door (the native app plan §2.1) adds, only when `offline` is given:
 * - a code this phone let in offline that hasn't synced is refused here, before any request ("Scanned on this
 *   phone"), so a copy can't be let in again;
 * - with the switch on and Sheltüh unreachable (no answer, the timeout or a 5xx), a code this phone already
 *   admitted, let in or refused is refused with no override; any other code gets the amber "Offline: can't
 *   verify", where staff choose "Let in, check later" (queued, still amber) or "Don't let in".
 */
import {
  classifyDecode,
  DOOR_TIMING,
  isKnownOutcome,
  SameCodeFilter,
  UnresolvedScans,
  type CheckInResult,
  type DoorScan,
} from "~/shared";
import { minimumHold, returnAfter, toneOf, unresolvedScanOf, type AppDoorResult, type Sighting } from "./door-result";
import { isUnreachable, unverifiedReasonOf } from "./scan-errors";

/** What fills the scanner slot over the camera. */
export type ScanDisplay =
  | { kind: "none" }
  /** A request is in flight. `showText` turns on after 250 ms. */
  | { kind: "checking"; code: string; showText: boolean }
  /** `retrying`: a retry's request is in flight and the panel stays. */
  | { kind: "result"; id: number; result: AppDoorResult; retrying: boolean };

/** How a typed submission ended, for the field: cleared after a server answer, kept otherwise (to retry). */
export type ManualOutcome = "verified" | "unverified" | "ignored";

export interface ScanSnapshot {
  display: ScanDisplay;
  inFlight: boolean;
  paused: boolean;
}

/** The Offline door's side of a scan (src/door/offline/queue.ts EventDoorLog provides it). */
export interface OfflineDoorHooks {
  /** The "Offline door" switch is on. */
  enabled(): boolean;
  /** How this phone met `code` before, for this event and account; null if it never did (or forgot it). */
  sighting(code: string): Sighting | null;
  /** Whether another offline let-in fits (2,000 per event). */
  hasRoom(): boolean;
  /**
   * Stores a let-in for Sheltüh to check later: false when the event's 2,000 are all still waiting; rejects if it
   * couldn't be saved. Either way nobody is let in.
   */
  enqueue(scan: DoorScan, decidedAt: number): Promise<boolean>;
}

export interface ScanMachineOptions {
  /** Sends one scan. Rejections are read as Not verified. */
  send(scan: DoorScan, signal: AbortSignal): Promise<CheckInResult>;
  /** A fresh uuid (expo-crypto's randomUUID on the phone: Hermes has no crypto.randomUUID). */
  newRequestId(): string;
  now?: () => number;
  /** Every result as it appears: haptics and the announcement. */
  onResultShown?: (result: AppDoorResult) => void;
  /** Every server answer (not local refusals or failures): counters, and the Offline door's guard. */
  onServerResult?: (scan: DoorScan, result: CheckInResult) => void;
  offline?: OfflineDoorHooks;
}

/**
 * Rejects once `signal` aborts, so a stuck token refresh can't outlast the timeout. A moment after it, so a request
 * that stops with the signal says why itself (it was still renewing the sign-in, say).
 */
function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_, reject) => {
    const fail = () => setImmediate(() => reject(new Error("The check-in took too long.")));
    if (signal.aborted) fail();
    else signal.addEventListener("abort", fail);
  });
}

export class ScanMachine {
  private snapshot: ScanSnapshot = { display: { kind: "none" }, inFlight: false, paused: false };
  private readonly listeners = new Set<() => void>();
  private readonly filter = new SameCodeFilter(DOOR_TIMING.sameCodeMs);
  private readonly unresolved: UnresolvedScans;
  private readonly ownAdmissions = new Map<string, number>();
  private readonly now: () => number;
  private shownAt = 0;
  private nextId = 0;
  private controller: AbortController | null = null;
  private disposed = false;
  /** The auto-return countdown: which panel, how long it waits, when it started. */
  private returnTimer: ReturnType<typeof setTimeout> | undefined;
  private returning: { id: number; wait: number; startedAt: number } | null = null;
  /** What's left of a paused panel's countdown. */
  private remaining = { id: -1, ms: 0 };

  constructor(private readonly options: ScanMachineOptions) {
    this.now = options.now ?? Date.now;
    this.unresolved = new UnresolvedScans(DOOR_TIMING.unresolvedReuseMs, options.newRequestId);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ScanSnapshot => this.snapshot;

  /** Whether camera decodes can be taken right now (none while a request is out, or a panel holds the door). */
  get acceptingDecodes(): boolean {
    const { display, inFlight } = this.snapshot;
    return !inFlight && !(display.kind === "result" && minimumHold(display.result) === Infinity);
  }

  /** A decode from the camera (the QR's text). Ignored unless it's a new scan the rules allow. */
  submitDecoded(raw: string): void {
    if (this.disposed || this.snapshot.inFlight) return;
    const now = this.now();
    const current = this.snapshot.display;
    if (current.kind === "result" && now - this.shownAt < minimumHold(current.result)) return;
    const decoded = classifyDecode(raw);
    if (this.filter.shouldIgnore(decoded.key, now)) return;
    if (decoded.kind === "foreign") {
      this.setDisplay({ kind: "none" });
      this.present({ kind: "foreign" }, decoded.key);
      return;
    }
    const scan = this.unresolved.scanFor(decoded.code, now);
    if (this.refusedAsPending(scan)) return;
    void this.send(scan, false);
  }

  /** A typed code (already canonical). Retyping the code of an unresolved panel retries it. */
  async submitManual(code: string): Promise<ManualOutcome> {
    if (this.disposed || this.snapshot.inFlight) return "ignored";
    const current = this.snapshot.display;
    const scan = this.unresolved.scanFor(code, this.now());
    if (this.refusedAsPending(scan)) return "unverified";
    const unresolved = current.kind === "result" ? unresolvedScanOf(current.result) : null;
    if (unresolved && unresolved.code === code) return this.send(unresolved, true);
    return this.send(scan, false);
  }

  /** Retry the Not-verified (or offline) scan with its own request id. */
  retry(): void {
    const current = this.snapshot.display;
    if (this.snapshot.inFlight || current.kind !== "result") return;
    if (current.result.kind !== "unverified" && current.result.kind !== "offline") return;
    void this.send(current.result.scan, true);
  }

  /** "Let in, check later" on the offline panel: queued (and said so, in amber), never green. */
  async letInOffline(): Promise<void> {
    const offline = this.options.offline;
    const current = this.snapshot.display;
    if (!offline || this.snapshot.inFlight || current.kind !== "result" || current.result.kind !== "offline") return;
    const { scan } = current.result;
    if (!offline.hasRoom()) {
      this.replaceResult(current.id, { ...current.result, problem: "full" });
      return;
    }
    this.setInFlight(true);
    try {
      const queued = await offline.enqueue(scan, this.now());
      if (this.disposed) return;
      if (!queued) {
        this.setInFlight(false);
        this.replaceResult(current.id, { ...current.result, problem: "full" });
        return;
      }
      // The queued entry owns the request id now: its sync replays it.
      this.unresolved.resolve(scan.code);
      this.setInFlight(false);
      this.present({ kind: "queued", scan }, `ticket:${scan.code}`);
    } catch {
      if (this.disposed) return;
      this.setInFlight(false);
      this.replaceResult(current.id, { ...current.result, problem: "save-failed" });
    }
  }

  /**
   * "Scan next" / "Scan another" / "Don't let in": back to the viewfinder. With `id`, only if that panel is still
   * the one showing (a later scan's panel stays).
   */
  dismiss(id?: number): void {
    const current = this.snapshot.display;
    if (current.kind === "result" && (id === undefined || current.id === id)) this.setDisplay({ kind: "none" });
  }

  /** The auto-return waits while paused (VoiceOver is on the panel, or the undo sheet it opened is open). */
  setPaused(paused: boolean): void {
    if (this.snapshot.paused === paused) return;
    this.update({ paused });
  }

  dispose(): void {
    this.disposed = true;
    this.controller?.abort();
    this.stopReturn();
    this.listeners.clear();
  }

  /** A code this phone let in offline that Sheltüh hasn't checked: refused here, nothing sent. */
  private refusedAsPending(scan: DoorScan): boolean {
    const sighting = this.options.offline?.sighting(scan.code);
    if (!sighting?.pending) return false;
    this.setDisplay({ kind: "none" });
    this.present({ kind: "seen-here", scan, sighting }, `ticket:${scan.code}`);
    return true;
  }

  private async send(scan: DoorScan, retry: boolean): Promise<ManualOutcome> {
    this.setInFlight(true);
    let checkingTimer: ReturnType<typeof setTimeout> | undefined;
    const current = this.snapshot.display;
    if (retry && current.kind === "result") {
      this.setDisplay({ ...current, retrying: true });
    } else {
      // The current panel goes at once: the viewfinder shows before the next result.
      this.setDisplay({ kind: "checking", code: scan.code, showText: false });
      checkingTimer = setTimeout(() => {
        const now = this.snapshot.display;
        if (now.kind === "checking" && now.code === scan.code) this.setDisplay({ ...now, showText: true });
      }, DOOR_TIMING.checkingDelayMs);
    }

    const abort = new AbortController();
    this.controller = abort;
    const timeout = setTimeout(() => abort.abort(), DOOR_TIMING.requestTimeoutMs);
    const key = `ticket:${scan.code}`;
    try {
      const result = await Promise.race([this.options.send(scan, abort.signal), untilAborted(abort.signal)]);
      if (this.disposed) return "ignored";
      const now = this.now();
      const ownAt = this.ownAdmissions.get(scan.code);
      const ownAgoMs =
        result.outcome === "already_checked_in" && ownAt !== undefined && now - ownAt < DOOR_TIMING.ownScanWindowMs ? now - ownAt : null;
      if (result.outcome === "admitted") this.ownAdmissions.set(scan.code, now);
      if (isKnownOutcome(result)) this.unresolved.resolve(scan.code);
      else this.unresolved.remember(scan, now);
      this.setInFlight(false);
      this.present({ kind: "server", scan, result, ownAgoMs }, key);
      this.options.onServerResult?.(scan, result);
      // An answer this build doesn't know is Not verified: the field keeps the code.
      return isKnownOutcome(result) ? "verified" : "unverified";
    } catch (error) {
      if (this.disposed) return "ignored";
      this.unresolved.remember(scan, this.now());
      this.setInFlight(false);
      this.present(this.failureResult(scan, error), key);
      return "unverified";
    } finally {
      clearTimeout(timeout);
      clearTimeout(checkingTimer);
      if (this.controller === abort) this.controller = null;
    }
  }

  /** Not verified, or (Offline door on, Sheltüh unreachable) the guard's refusal or the staff's choice. */
  private failureResult(scan: DoorScan, error: unknown): AppDoorResult {
    const reason = unverifiedReasonOf(error);
    const offline = this.options.offline;
    if (!offline?.enabled() || !isUnreachable(error)) return { kind: "unverified", scan, reason };
    const sighting = offline.sighting(scan.code);
    if (sighting) return { kind: "seen-here", scan, sighting };
    return { kind: "offline", scan, reason, problem: offline.hasRoom() ? null : "full" };
  }

  private present(result: AppDoorResult, key: string): void {
    const now = this.now();
    this.filter.markShown(key, now);
    this.shownAt = now;
    this.nextId += 1;
    this.update({ display: { kind: "result", id: this.nextId, result, retrying: false }, paused: false });
    this.options.onResultShown?.(result);
  }

  /** The same panel (its countdown and hold unchanged) with new contents. */
  private replaceResult(id: number, result: AppDoorResult): void {
    const current = this.snapshot.display;
    if (current.kind === "result" && current.id === id) this.update({ display: { ...current, result, retrying: false } });
  }

  private setDisplay(display: ScanDisplay): void {
    this.update(display.kind === "result" ? { display } : { display, paused: false });
  }

  private setInFlight(inFlight: boolean): void {
    this.update({ inFlight });
  }

  private update(patch: Partial<ScanSnapshot>): void {
    if (this.disposed) return;
    const before = this.snapshot;
    this.snapshot = { ...before, ...patch };
    const displayChanged = before.display !== this.snapshot.display;
    if (displayChanged || before.paused !== this.snapshot.paused) this.scheduleReturn(displayChanged);
    for (const listener of this.listeners) listener();
  }

  private stopReturn(): void {
    if (this.returnTimer === undefined || !this.returning) return;
    clearTimeout(this.returnTimer);
    this.returnTimer = undefined;
    const { id, wait, startedAt } = this.returning;
    this.remaining = { id, ms: Math.max(0, wait - (this.now() - startedAt)) };
    this.returning = null;
  }

  /**
   * As the web's auto-return effect: a panel that returns by itself counts down unless paused; a pause keeps
   * what's left of its countdown for when it resumes. A retry's busy state, or new contents for the same panel,
   * leave a running countdown alone.
   */
  private scheduleReturn(displayChanged: boolean): void {
    const display = this.snapshot.display;
    const sameRunning =
      displayChanged && display.kind === "result" && this.returning?.id === display.id && !this.snapshot.paused;
    if (sameRunning) return;
    this.stopReturn();
    if (display.kind !== "result" || this.snapshot.paused) return;
    const total = returnAfter(display.result);
    if (total === null) return;
    const id = display.id;
    const wait = this.remaining.id === id ? this.remaining.ms : total;
    this.returning = { id, wait, startedAt: this.now() };
    this.returnTimer = setTimeout(() => {
      this.returnTimer = undefined;
      this.returning = null;
      const now = this.snapshot.display;
      if (now.kind === "result" && now.id === id) this.setDisplay({ kind: "none" });
    }, wait);
  }
}

export { toneOf };
