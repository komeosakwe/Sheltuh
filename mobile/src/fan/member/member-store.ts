import { RequestAbortedError } from "~/api/client";
import { MemberError, toMemberError } from "~/api/member";

/**
 * One account's saved events and followed hosts, as the fan side shows them: no React, no native module. A toggle
 * shows at once (optimistic), sends one request, and takes the server's answer; a failure puts it back as it was
 * and is handed to `onFailure` to say. Each id has at most one request out: a tap while it's out is ignored (the
 * toggle returns false). A read of the ids (on sign-in, on coming back to the app) never undoes a toggle made
 * after it began. Once stopped, nothing it was doing lands any more. Failures go to whoever listens (`onFailure`:
 * the provider, from an effect); with no one listening, a failure is only undone. A toggle the server settles goes
 * to `onSettled` listeners, once per toggle however many buttons show that id (the provider says it).
 */

export type MemberAction = "save" | "follow";

/** The account's calls (src/api/member.ts, bound to the API client). Each resolves to the server's state. */
export interface MemberCalls {
  save(eventId: string, signal: AbortSignal): Promise<boolean>;
  unsave(eventId: string, signal: AbortSignal): Promise<boolean>;
  follow(organiserId: string, signal: AbortSignal): Promise<boolean>;
  unfollow(organiserId: string, signal: AbortSignal): Promise<void>;
  savedIds(signal: AbortSignal): Promise<string[]>;
  followingIds(signal: AbortSignal): Promise<string[]>;
}

/** A toggle that didn't happen: undone, to be said. `on` is what was asked for (true: save or follow). */
export interface MemberFailure {
  action: MemberAction;
  id: string;
  on: boolean;
  error: MemberError;
}

/** A toggle the server answered: `asked` is what was asked for, `on` what the server says now. */
export interface MemberSettled {
  action: MemberAction;
  id: string;
  asked: boolean;
  on: boolean;
}

export interface MemberSnapshot {
  saved: ReadonlySet<string>;
  following: ReadonlySet<string>;
  /** "action:id" for each toggle with its request out. */
  pending: ReadonlySet<string>;
  /** Whether the ids have been read since the account signed in (both lists). */
  loaded: boolean;
  /** The last read of the ids failed (until one succeeds): the buttons stop waiting on it. */
  readFailed: boolean;
}

/** How soon coming back to the app reads the ids again. */
export const REFRESH_AFTER_MS = 60_000;

const key = (action: MemberAction, id: string) => `${action}:${id}`;

export class MemberStore {
  private snapshot: MemberSnapshot = { saved: new Set(), following: new Set(), pending: new Set(), loaded: false, readFailed: false };
  private readonly listeners = new Set<() => void>();
  private controller = new AbortController();
  /** Counts toggles; each id's last toggle's number, so a read that began before it leaves that id alone. */
  private toggles = 0;
  private readonly touched = new Map<string, number>();
  /** Each event marked saved from a Saved page (markSaved), by the same count: a read that began before keeps it. */
  private readonly marked = new Map<string, number>();
  private reading: Promise<void> | null = null;
  private lastRead: number | null = null;
  private running = false;
  private readonly failureListeners = new Set<(failure: MemberFailure) => void>();
  private readonly settledListeners = new Set<(settled: MemberSettled) => void>();

  constructor(
    private readonly calls: MemberCalls,
    private readonly now: () => number = Date.now,
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): MemberSnapshot => this.snapshot;

  /** Tells `listener` about each undone toggle; returns the way to stop. */
  onFailure(listener: (failure: MemberFailure) => void): () => void {
    this.failureListeners.add(listener);
    return () => this.failureListeners.delete(listener);
  }

  /** Tells `listener` about each toggle the server answered (not an undone one); returns the way to stop. */
  onSettled(listener: (settled: MemberSettled) => void): () => void {
    this.settledListeners.add(listener);
    return () => this.settledListeners.delete(listener);
  }

  private set(next: Partial<MemberSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) listener();
  }

  private listOf(action: MemberAction): ReadonlySet<string> {
    return action === "save" ? this.snapshot.saved : this.snapshot.following;
  }

  private setOn(action: MemberAction, id: string, on: boolean): void {
    const list = new Set(this.listOf(action));
    if (on) list.add(id);
    else list.delete(id);
    this.set(action === "save" ? { saved: list } : { following: list });
  }

  isOn(action: MemberAction, id: string): boolean {
    return this.listOf(action).has(id);
  }

  isPending(action: MemberAction, id: string): boolean {
    return this.snapshot.pending.has(key(action, id));
  }

  /** Starts (or restarts) the store: reads the ids. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.controller = new AbortController();
    void this.refresh();
  }

  /** Stops it for good (until started again): requests out are cancelled, and their answers never land. */
  stop(): void {
    this.running = false;
    this.controller.abort();
    this.reading = null;
    if (this.snapshot.pending.size > 0) this.set({ pending: new Set() });
  }

  /** Reads the ids again if they haven't been read in REFRESH_AFTER_MS (or the last read failed). */
  refreshIfStale(): Promise<void> {
    return this.lastRead === null || this.now() - this.lastRead >= REFRESH_AFTER_MS ? this.refresh() : Promise.resolve();
  }

  /**
   * Reads both lists (one read at a time). A list that couldn't be read keeps what's shown, and the next return to
   * the app tries again. Rejects with the MemberError, for a caller that wants to say it; the provider's own reads
   * hand a "signed-out" one to the session check.
   */
  refresh(): Promise<void> {
    if (!this.running) return Promise.resolve();
    if (this.reading) return this.reading;
    const signal = this.controller.signal;
    const from = this.toggles;
    const read = Promise.allSettled([this.calls.savedIds(signal), this.calls.followingIds(signal)]).then(([saved, following]) => {
      if (signal.aborted) return;
      this.reading = null;
      const next: Partial<MemberSnapshot> = {};
      if (saved.status === "fulfilled") next.saved = this.merge("save", saved.value, from);
      if (following.status === "fulfilled") next.following = this.merge("follow", following.value, from);
      const failed = [saved, following].find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (!failed) {
        this.lastRead = this.now();
        next.loaded = true;
      }
      next.readFailed = failed !== undefined;
      this.set(next);
      if (failed) throw toMemberError(failed.reason);
    });
    this.reading = read;
    // The provider's refreshes don't wait on it: never an unhandled rejection.
    read.catch(() => undefined);
    return read;
  }

  /**
   * The server's list, but each id toggled since the read began, or with a toggle still out (sent before the read
   * began, so the read may not see it), keeps what's shown: the toggle's own answer settles it.
   */
  private merge(action: MemberAction, ids: readonly string[], from: number): Set<string> {
    const next = new Set(ids);
    for (const [touchedKey, at] of this.touched) {
      if (!touchedKey.startsWith(`${action}:`)) continue;
      if (at <= from && !this.snapshot.pending.has(touchedKey)) continue;
      const id = touchedKey.slice(action.length + 1);
      if (this.isOn(action, id)) next.add(id);
      else next.delete(id);
    }
    if (action === "save") {
      for (const [id, at] of this.marked) if (at > from && this.isOn("save", id) && !this.touched.has(key("save", id))) next.add(id);
    }
    return next;
  }

  /**
   * Marks `eventIds` as saved: they came in a page of the account's saved events (GET /favourites), which can be newer
   * than the ids read. An id with a toggle out, or toggled since the account signed in, is left as it is (its own
   * answer, or the next read of the ids, settles it). A read of the ids that began before the mark keeps it.
   */
  markSaved(eventIds: readonly string[]): void {
    if (!this.running) return;
    let next: Set<string> | null = null;
    for (const id of eventIds) {
      const k = key("save", id);
      if (this.snapshot.saved.has(id) || this.touched.has(k) || this.snapshot.pending.has(k)) continue;
      next ??= new Set(this.snapshot.saved);
      next.add(id);
      this.marked.set(id, ++this.toggles);
    }
    if (next) this.set({ saved: next });
  }

  /**
   * Saves or unsaves (follows or unfollows) `id`, shown at once. False when it didn't start: a request for that id
   * is already out, or the store has stopped.
   */
  toggle(action: MemberAction, id: string): boolean {
    const k = key(action, id);
    if (!this.running || this.snapshot.pending.has(k)) return false;
    const was = this.isOn(action, id);
    const on = !was;
    this.touched.set(k, ++this.toggles);
    const pending = new Set(this.snapshot.pending);
    pending.add(k);
    this.set({ pending });
    this.setOn(action, id, on);
    const signal = this.controller.signal;
    void this.send(action, id, on, signal).then(
      (result) => {
        if (signal.aborted) return;
        this.touched.set(k, ++this.toggles);
        this.settle(k);
        this.setOn(action, id, result);
        for (const listener of this.settledListeners) listener({ action, id, asked: on, on: result });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        this.touched.set(k, ++this.toggles);
        this.settle(k);
        this.setOn(action, id, was);
        const failure = toMemberError(error);
        // The store's own cancel is the only one, and it returned above.
        if (failure instanceof RequestAbortedError) return;
        for (const listener of this.failureListeners) listener({ action, id, on, error: failure });
      },
    );
    return true;
  }

  private settle(k: string): void {
    const pending = new Set(this.snapshot.pending);
    pending.delete(k);
    this.set({ pending });
  }

  private async send(action: MemberAction, id: string, on: boolean, signal: AbortSignal): Promise<boolean> {
    if (action === "save") return on ? this.calls.save(id, signal) : this.calls.unsave(id, signal);
    if (on) return this.calls.follow(id, signal);
    await this.calls.unfollow(id, signal);
    return false;
  }
}
