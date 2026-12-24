import { describe, expect, it } from "vitest";
import { concurrencyLimit, POOL_MAX } from "@/lib/server/db";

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
