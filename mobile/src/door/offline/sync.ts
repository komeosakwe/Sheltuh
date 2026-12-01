/**
 * Replaying the Offline door's let-ins (the native app plan §2.1.4): oldest first, one at a time, yielding to
 * live scans, each with the request id its scan was given (so a scan the server did process replays its answer).
 *
 * | Answer | The let-in | The queue |
 * | --- | --- | --- |
 * | `admitted` | synced | next |
 * | a refusal, or an outcome this build doesn't know | Needs review (with the answer) | next |
 * | 404, 409 (and 400, 403, 413: resending can't help) | Couldn't sync | next |
 * | 401 | stays pending | paused until someone signs in again |
 * | 429 | stays pending | waits for Retry-After (the API sends 300 s) |
 * | no answer, the timeout, 5xx | stays pending | backs off: 2 s, 4 s, 8 s … up to a minute |
 *
 * Replays share the account's 600-per-5-minutes allowance with every live scan on every phone on that login, so
 * they're paced: at most one a second, and at most REPLAY_BUDGET in any 5 minutes. A live scan's 429 pauses them
 * for its Retry-After too (`pauseFor`). They're only sent while the signed-in account is the queue's own.
 */
import { ApiError } from "~/api/client";
import { DOOR_TIMING, isKnownOutcome, type CheckInResult, type DoorScan } from "~/shared";
import type { DoorEntry, DoorStore, SyncAnswer } from "./store";

/** What one replay's answer means for the let-in and the queue. */
export type SyncStep =
  | { kind: "synced"; answer: SyncAnswer; checkInId?: string }
  | { kind: "review"; answer: SyncAnswer }
  | { kind: "failed"; status: number }
  | { kind: "signed-out" }
  | { kind: "wait"; ms: number }
  | { kind: "backoff" };

/** Without a Retry-After, a 429 waits as long as the API's window (5 minutes). */
export const DEFAULT_RETRY_AFTER_MS = 300_000;
export const BACKOFF_FIRST_MS = 2000;
export const BACKOFF_MAX_MS = 60_000;
/** A replay never starts while a live scan is in flight, nor this soon after one. */
export const LIVE_QUIET_MS = 1500;
/** At most one replay a second. */
export const REPLAY_GAP_MS = 1000;
/** At most this many replays in any REPLAY_WINDOW_MS: half the API's 600, leaving the rest to live scans. */
export const REPLAY_BUDGET = 300;
export const REPLAY_WINDOW_MS = 300_000;

function answerOf(result: CheckInResult): SyncAnswer {
  return {
    outcome: String(result.outcome),
    ...(result.ticket ? { ticketTypeName: result.ticket.ticketTypeName } : {}),
    ...(result.checkedInAt ? { checkedInAt: result.checkedInAt } : {}),
    ...(result.otherEventTitle ? { otherEventTitle: result.otherEventTitle } : {}),
  };
}

export function classifySync(reply: { result: CheckInResult } | { error: unknown }): SyncStep {
  if ("result" in reply) {
    const { result } = reply;
    if (isKnownOutcome(result) && result.outcome === "admitted") {
      return { kind: "synced", answer: answerOf(result), ...(result.checkInId ? { checkInId: result.checkInId } : {}) };
    }
    return { kind: "review", answer: answerOf(result) };
  }
  const { error } = reply;
  if (!(error instanceof ApiError) || error.status === 0 || error.status >= 500) return { kind: "backoff" };
  switch (error.status) {
    case 401:
      return { kind: "signed-out" };
    case 429:
      return { kind: "wait", ms: error.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS };
    case 400:
    case 403:
    case 404:
    case 409:
    case 413:
      return { kind: "failed", status: error.status };
    default:
      return { kind: "backoff" };
  }
}

export function backoffMs(failures: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** Math.max(0, failures - 1));
}

export type SyncStatus =
  | { kind: "idle" }
  | { kind: "syncing" }
  /**
   * `rate-limited`: Sheltüh asked to wait (a replay's or a live scan's 429); `unreachable`: backing off after no
   * answer or a 5xx; `paced`: this phone's replay budget for the last 5 minutes is spent.
   */
  | { kind: "waiting"; until: number; why: "rate-limited" | "unreachable" | "paced" }
  /** A 401: nothing more syncs until someone signs in again. */
  | { kind: "signed-out" }
  | { kind: "stopped" };

export interface SyncOptions {
  store: DoorStore;
  account: string;
  send(eventId: string, scan: DoorScan, signal: AbortSignal): Promise<CheckInResult>;
  /** A live scan's request is out now, or ended under LIVE_QUIET_MS ago. */
  liveBusy(): boolean;
  /** A let-in's answer was stored (the open door updates its guard and Needs review). */
  onSettled(entry: DoorEntry): void;
  onStatus(status: SyncStatus): void;
  /** Whether a replay may go now: the signed-in account is this queue's (anything else pauses it as signed out). */
  canSend?(): boolean;
  /** The pacing (REPLAY_GAP_MS, REPLAY_BUDGET, REPLAY_WINDOW_MS unless a test sets it smaller). */
  pace?: { gapMs: number; budget: number; windowMs: number };
  now?: () => number;
}

/**
 * When recent replays went, per store and account: shared by every runner for them, so a runner made again (after
 * a sign-out and back, say) keeps to the same one-a-second gap and 5-minute budget as one that never stopped.
 */
const histories = new WeakMap<DoorStore, Map<string, number[]>>();
function historyFor(store: DoorStore, account: string): number[] {
  let byAccount = histories.get(store);
  if (!byAccount) {
    byAccount = new Map();
    histories.set(store, byAccount);
  }
  let sent = byAccount.get(account);
  if (!sent) {
    sent = [];
    byAccount.set(account, sent);
  }
  return sent;
}

export class SyncRunner {
  private status: SyncStatus = { kind: "idle" };
  private running = false;
  /** A kick, or a timer, came while a run was going: run again once it ends (if nothing else is scheduled). */
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private controller: AbortController | null = null;
  private disposed = false;
  /** Sheltüh's 429 deadline (epoch ms): no replay is sent before it, whatever the status says. */
  private rateLimitedUntil = 0;
  /** When recent replays went, for the pacing (shared per store and account). */
  private readonly sent: number[];
  private readonly now: () => number;

  constructor(private readonly options: SyncOptions) {
    this.now = options.now ?? Date.now;
    this.sent = historyFor(options.store, options.account);
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  /**
   * Sync now if there's anything to sync: on opening the door, after a let-in, when the phone is back online, and
   * when the app comes to the front. A back-off is cut short; a 429's wait and the pacing still hold, because both
   * are checked again before anything is sent.
   */
  kick(): void {
    if (!this.mayRun()) return;
    if (this.running) {
      this.again = true;
      return;
    }
    this.clearTimer();
    void this.run();
  }

  /** After a 401: try again (the app came to the front, or the token was refreshed). Another 401 pauses again. */
  resume(): void {
    if (this.status.kind !== "signed-out") return;
    this.setStatus({ kind: "idle" });
    this.kick();
  }

  /** After stop(): ready to sync again. Never after dispose(). */
  start(): void {
    if (!this.disposed && this.status.kind === "stopped") this.setStatus({ kind: "idle" });
  }

  /**
   * Sheltüh asked to wait (a live scan's 429, a replay's, or a wait remembered from before a restart): no replay
   * until `until`. A later deadline replaces an earlier one; an earlier one never shortens it.
   */
  waitUntil(until: number): void {
    if (this.disposed) return;
    this.rateLimitedUntil = Math.max(this.rateLimitedUntil, until);
    if (!this.mayRun() || this.rateLimitedUntil <= this.now()) return;
    this.setStatus({ kind: "waiting", until: this.rateLimitedUntil, why: "rate-limited" });
    this.later(this.rateLimitedUntil - this.now());
  }

  /** For good: the door closed, or the account changed. start() won't bring it back. */
  dispose(): void {
    this.disposed = true;
    this.stop();
  }

  stop(): void {
    this.setStatus({ kind: "stopped" });
    this.clearTimer();
    this.controller?.abort();
  }

  private mayRun(): boolean {
    return !this.disposed && this.status.kind !== "stopped" && this.status.kind !== "signed-out";
  }

  /** How long before the next replay may go: a second after the last, and within the 5-minute budget. */
  private paceMs(): { ms: number; why: "gap" | "paced" } {
    const { gapMs, budget, windowMs } = this.options.pace ?? { gapMs: REPLAY_GAP_MS, budget: REPLAY_BUDGET, windowMs: REPLAY_WINDOW_MS };
    const now = this.now();
    // In place: the list is shared with any other runner for this store and account.
    while (this.sent.length > 0 && now - this.sent[0] >= windowMs) this.sent.shift();
    if (this.sent.length >= budget) return { ms: this.sent[0] + windowMs - now, why: "paced" };
    const last = this.sent[this.sent.length - 1];
    return { ms: last === undefined ? 0 : Math.max(0, last + gapMs - now), why: "gap" };
  }

  /** Read fresh each time: stop() can come while a replay is out. */
  private isStopped(): boolean {
    return this.status.kind === "stopped";
  }

  private clearTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private setStatus(status: SyncStatus): void {
    this.status = status;
    this.options.onStatus(status);
  }

  private later(ms: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.mayRun()) return;
      // A replay is still out: wake once it settles (the deadline is checked again before the next one goes).
      if (this.running) this.again = true;
      else void this.run();
    }, ms);
  }

  /** Waits out what's left of Sheltüh's deadline, or `ms` (a back-off), whichever is longer. */
  private backOff(ms: number): void {
    const rateLeft = this.rateLimitedUntil - this.now();
    if (rateLeft >= ms) {
      this.setStatus({ kind: "waiting", until: this.rateLimitedUntil, why: "rate-limited" });
      this.later(rateLeft);
      return;
    }
    this.setStatus({ kind: "waiting", until: this.now() + ms, why: "unreachable" });
    this.later(ms);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.loop();
    } catch {
      // The store failed (SQLite, the keychain): try again later rather than spin, but not after stop(), and
      // never sooner than Sheltüh's own wait.
      if (this.mayRun()) {
        this.failures += 1;
        this.backOff(backoffMs(this.failures));
      }
    } finally {
      this.running = false;
      // Something asked for a run while this one went (a kick, or a wait that ran out mid-replay), and nothing
      // else is scheduled: go again. A timer that's set (a back-off, a wait still in force) is left to fire.
      if (this.again && this.timer === undefined && this.mayRun()) {
        this.again = false;
        void this.run();
      }
    }
  }

  private async loop(): Promise<void> {
    for (;;) {
      if (!this.mayRun()) return;
      if (this.options.liveBusy()) {
        // Live scans come first: look again shortly.
        this.setStatus({ kind: "syncing" });
        this.later(LIVE_QUIET_MS);
        return;
      }
      if (this.options.canSend && !this.options.canSend()) {
        // Not this queue's account any more (signing out, or another account): nothing goes.
        this.setStatus({ kind: "signed-out" });
        return;
      }
      const entry = await this.options.store.nextPending(this.options.account);
      if (!this.mayRun()) return;
      if (!entry || !entry.payload.code || !entry.payload.requestId) {
        if (entry) {
          // A pending row without its code can't be replayed (it shouldn't exist): it needs a person.
          await this.settle(entry, { kind: "failed", status: 0 });
          continue;
        }
        this.setStatus({ kind: "idle" });
        if (this.again) {
          this.again = false;
          continue;
        }
        return;
      }
      // Right before sending, everything is checked again (reading the queue takes a moment): Sheltüh's deadline,
      // a live scan that started meanwhile, then the pace.
      const rateLeft = this.rateLimitedUntil - this.now();
      if (rateLeft > 0) {
        this.setStatus({ kind: "waiting", until: this.rateLimitedUntil, why: "rate-limited" });
        this.later(rateLeft);
        return;
      }
      if (this.options.liveBusy()) {
        this.setStatus({ kind: "syncing" });
        this.later(LIVE_QUIET_MS);
        return;
      }
      const wait = this.paceMs();
      if (wait.ms > 0) {
        if (wait.why === "paced") this.setStatus({ kind: "waiting", until: this.now() + wait.ms, why: "paced" });
        else this.setStatus({ kind: "syncing" });
        this.later(wait.ms);
        return;
      }
      this.again = false;
      this.setStatus({ kind: "syncing" });
      this.sent.push(this.now());
      const step = await this.replay(entry, { code: entry.payload.code, requestId: entry.payload.requestId });
      if (this.isStopped()) return;
      switch (step.kind) {
        case "synced":
        case "review":
        case "failed":
          this.failures = 0;
          await this.settle(entry, step);
          // A 429 that came while this was out is checked before the next send.
          continue;
        case "signed-out":
          this.setStatus({ kind: "signed-out" });
          return;
        case "wait":
          // Retry-After: 0, or a date already past: nothing to wait for, so on at the replay pace (checked at the top).
          if (step.ms <= 0) continue;
          this.waitUntil(this.now() + step.ms);
          return;
        case "backoff":
          this.failures += 1;
          this.backOff(backoffMs(this.failures));
          return;
      }
    }
  }

  private async replay(entry: DoorEntry, scan: DoorScan): Promise<SyncStep> {
    const abort = new AbortController();
    this.controller = abort;
    const timeout = setTimeout(() => abort.abort(), DOOR_TIMING.requestTimeoutMs);
    try {
      return classifySync({ result: await this.options.send(entry.eventId, scan, abort.signal) });
    } catch (error) {
      return classifySync({ error });
    } finally {
      clearTimeout(timeout);
      if (this.controller === abort) this.controller = null;
    }
  }

  private async settle(entry: DoorEntry, step: Extract<SyncStep, { kind: "synced" | "review" | "failed" }>): Promise<void> {
    const settledAt = this.now();
    const next: DoorEntry =
      step.kind === "failed"
        ? { ...entry, state: "failed", settledAt, payload: { ...entry.payload, failedStatus: step.status } }
        : {
            ...entry,
            state: step.kind,
            settledAt,
            payload: {
              ...entry.payload,
              answer: step.answer,
              ...(step.kind === "synced" && step.checkInId ? { checkInId: step.checkInId } : {}),
            },
          };
    this.options.onSettled(await this.options.store.update(this.options.account, next));
  }
}
