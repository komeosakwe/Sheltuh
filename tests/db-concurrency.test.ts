import { afterEach, describe, expect, it, vi } from "vitest";
import { concurrencyLimit, DATABASE_BUSY_MESSAGE, POOL_MAX, QUEUE_MAX_WAIT_MS } from "@/lib/server/db";
import { HttpError } from "@/lib/server/http";

/**
 * lib/server/db.ts: never more queries in flight than pool connections, so
 * postgres.js never pipelines onto a busy connection (which stalled organiser
 * analytics behind Supabase's transaction pooler).
 */
describe("concurrencyLimit", () => {
  it("runs at most `max` tasks at once, starts the rest in order, and returns each result", async () => {
    const run = concurrencyLimit(POOL_MAX);
    let active = 0;
    let peak = 0;
    const started: number[] = [];
    const tasks = Array.from({ length: 14 }, (_, i) =>
      run(async () => {
        started.push(i);
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5 + (i % 3)));
        active -= 1;
        return i * 2;
      }),
    );
    expect(await Promise.all(tasks)).toEqual(Array.from({ length: 14 }, (_, i) => i * 2));
    expect(peak).toBe(POOL_MAX);
    expect(started).toEqual(Array.from({ length: 14 }, (_, i) => i));
  });

  it("frees the slot when a task fails, so later tasks still run", async () => {
    const run = concurrencyLimit(1);
    const failed = run(() => Promise.reject(new Error("boom")));
    const next = run(async () => "ok");
    await expect(failed).rejects.toThrow("boom");
    await expect(next).resolves.toBe("ok");
  });

  it("a task arriving just as another finishes doesn't slip in beside the one that was waiting", async () => {
    const run = concurrencyLimit(1);
    let active = 0;
    let peak = 0;
    const order: string[] = [];
    const task = (name: string) => async () => {
      order.push(name);
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
    };
    let finish = () => {};
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const first = run(() => gate);
    const waiting = run(task("waiting"));
    // Runs after the first task's slot is given up, and before the waiting one resumes.
    const late = gate.then(() => run(task("late")));
    finish();
    await Promise.all([first, waiting, late]);
    expect([peak, order]).toEqual([1, ["waiting", "late"]]);
  });
});

/** A task that runs until `finish()` is called, and says whether it ever started. */
function held<T>(value: T) {
  let finish = () => {};
  const gate = new Promise<void>((resolve) => (finish = resolve));
  const state = { started: false };
  const task = async () => {
    state.started = true;
    await gate;
    return value;
  };
  return { task, finish, state };
}

describe("concurrencyLimit: a maximum wait", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("the pool's default is 10 seconds", () => {
    expect(QUEUE_MAX_WAIT_MS).toBe(10_000);
  });

  it("a task that waited the whole time is turned away with a 503, leaves the line and never runs", async () => {
    vi.useFakeTimers();
    const turnedAway = vi.fn();
    const run = concurrencyLimit(1, { maxWaitMs: 1_000, onTurnedAway: turnedAway });
    const first = held("first");
    const second = held("second");
    const running = run(first.task);
    const waiting = run(second.task);
    const outcome = waiting.catch((err: unknown) => err);

    await vi.advanceTimersByTimeAsync(999);
    expect(turnedAway).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const err = await outcome;
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).statusCode).toBe(503);
    expect((err as HttpError).message).toBe(DATABASE_BUSY_MESSAGE);
    expect(DATABASE_BUSY_MESSAGE).toBe("Sheltüh is busy. Try again in a moment.");
    expect(turnedAway).toHaveBeenCalledTimes(1);

    // The slot comes free: the one turned away still never runs, and the limiter still works.
    first.finish();
    await expect(running).resolves.toBe("first");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(second.state.started).toBe(false);
    await expect(run(async () => "after")).resolves.toBe("after");
  });

  it("a task given its slot in time runs, and its timer never turns it away afterwards", async () => {
    vi.useFakeTimers();
    const turnedAway = vi.fn();
    const run = concurrencyLimit(1, { maxWaitMs: 1_000, onTurnedAway: turnedAway });
    const first = held("first");
    const second = held("second");
    const running = run(first.task);
    const waiting = run(second.task);

    await vi.advanceTimersByTimeAsync(900);
    first.finish();
    await expect(running).resolves.toBe("first");
    // Well past its limit while it runs: the wait is for a slot, not for the task.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(second.state.started).toBe(true);
    second.finish();
    await expect(waiting).resolves.toBe("second");
    expect(turnedAway).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("only the one that timed out leaves: those behind it keep their order and the slot count stays right", async () => {
    vi.useFakeTimers();
    const run = concurrencyLimit(2, { maxWaitMs: 1_000 });
    const a = held("a");
    const b = held("b");
    const runningA = run(a.task);
    const runningB = run(b.task);
    const order: string[] = [];
    let active = 0;
    let peak = 0;
    const quick = (name: string) => async () => {
      order.push(name);
      peak = Math.max(peak, ++active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return name;
    };
    const early = run(quick("early")).catch((err: unknown) => err);
    await vi.advanceTimersByTimeAsync(600);
    const later1 = run(quick("later1"));
    const later2 = run(quick("later2"));
    const later3 = run(quick("later3"));

    // `early` has waited 1 s; the three behind it only 400 ms.
    await vi.advanceTimersByTimeAsync(400);
    expect(await early).toBeInstanceOf(HttpError);
    a.finish();
    b.finish();
    await vi.advanceTimersByTimeAsync(100);
    expect(await Promise.all([runningA, runningB, later1, later2, later3])).toEqual(["a", "b", "later1", "later2", "later3"]);
    expect(order).toEqual(["later1", "later2", "later3"]);
    expect(peak).toBe(2);

    // Both slots are free again: two more run side by side at once.
    const c = held("c");
    const d = held("d");
    const runningC = run(c.task);
    const runningD = run(d.task);
    await vi.advanceTimersByTimeAsync(0);
    expect([c.state.started, d.state.started]).toEqual([true, true]);
    c.finish();
    d.finish();
    await Promise.all([runningC, runningD]);
  });

  it("without a maximum wait a task waits as long as it takes", async () => {
    vi.useFakeTimers();
    const run = concurrencyLimit(1);
    const first = held("first");
    const running = run(first.task);
    const waiting = run(async () => "patient");
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    first.finish();
    await expect(running).resolves.toBe("first");
    await expect(waiting).resolves.toBe("patient");
  });
});
