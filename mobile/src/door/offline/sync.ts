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
  /** `rate-limited`: Sheltüh asked to wait; `unreachable`: backing off after no answer or a 5xx. */
  | { kind: "waiting"; until: number; why: "rate-limited" | "unreachable" }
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
  now?: () => number;
}

export class SyncRunner {
  private status: SyncStatus = { kind: "idle" };
  private running = false;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private controller: AbortController | null = null;
  private readonly now: () => number;

  constructor(private readonly options: SyncOptions) {
    this.now = options.now ?? Date.now;
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  /**
   * Sync now if there's anything to sync: on opening the door, after a let-in, when the phone is back online, and
   * when the app comes to the front. A rate-limit wait is kept (Sheltüh asked for it); a back-off is cut short.
   */
  kick(): void {
    const status = this.status;
    if (status.kind === "stopped" || status.kind === "signed-out") return;
    if (status.kind === "waiting" && status.why === "rate-limited") return;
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

  /** After stop(): ready to sync again (the door's screens came back). */
  start(): void {
    if (this.status.kind === "stopped") this.setStatus({ kind: "idle" });
  }

  stop(): void {
    this.setStatus({ kind: "stopped" });
    this.clearTimer();
    this.controller?.abort();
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
      if (this.status.kind !== "stopped" && this.status.kind !== "signed-out") void this.run();
    }, ms);
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (;;) {
        if (this.isStopped()) return;
        if (this.options.liveBusy()) {
          // Live scans come first: look again shortly.
          this.setStatus({ kind: "syncing" });
          this.later(LIVE_QUIET_MS);
          return;
        }
        const entry = await this.options.store.nextPending(this.options.account);
        if (this.isStopped()) return;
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
        this.again = false;
        this.setStatus({ kind: "syncing" });
        const step = await this.replay(entry, { code: entry.payload.code, requestId: entry.payload.requestId });
        if (this.isStopped()) return;
        switch (step.kind) {
          case "synced":
          case "review":
          case "failed":
            this.failures = 0;
            await this.settle(entry, step);
            continue;
          case "signed-out":
            this.setStatus({ kind: "signed-out" });
            return;
          case "wait":
            this.setStatus({ kind: "waiting", until: this.now() + step.ms, why: "rate-limited" });
            this.later(step.ms);
            return;
          case "backoff": {
            this.failures += 1;
            const ms = backoffMs(this.failures);
            this.setStatus({ kind: "waiting", until: this.now() + ms, why: "unreachable" });
            this.later(ms);
            return;
          }
        }
      }
    } catch {
      // The store failed (SQLite, the keychain): try again later rather than spin.
      this.failures += 1;
      const ms = backoffMs(this.failures);
      this.setStatus({ kind: "waiting", until: this.now() + ms, why: "unreachable" });
      this.later(ms);
    } finally {
      this.running = false;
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
    await this.options.store.update(this.options.account, next);
    this.options.onSettled(next);
  }
}
