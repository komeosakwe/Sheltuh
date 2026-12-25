import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { maxDuration as emailOutboxMaxDuration } from "@/app/api/cron/email-outbox/route";
import { DRAIN_BUDGET_MS } from "@/lib/server/email-outbox";
import { CRON_MONITORS } from "@/lib/server/monitoring";

/**
 * vercel.json's crons (docs/schedules.md): the schedules the owner agreed for
 * Vercel Pro, every cron's route exists, and Sentry Crons expects each job on
 * the schedule it actually runs on.
 */

const root = path.resolve(import.meta.dirname, "..");
const vercel = JSON.parse(readFileSync(path.join(root, "vercel.json"), "utf8")) as {
  crons: { path: string; schedule: string }[];
};
const schedules = Object.fromEntries(vercel.crons.map((cron) => [cron.path, cron.schedule]));

describe("vercel.json crons", () => {
  it("runs the email queue every 5 minutes, payouts hourly, checkout expiry every 2 minutes and the sales mailboxes every 10", () => {
    expect(schedules).toEqual({
      "/api/cron/email-outbox": "*/5 * * * *",
      "/api/cron/payouts": "30 * * * *",
      "/api/cron/checkout-expiry": "*/2 * * * *",
      "/api/cron/sales-mail": "*/10 * * * *",
    });
  });

  it("each cron's route exists", () => {
    for (const cron of vercel.crons) {
      expect(existsSync(path.join(root, "app", cron.path, "route.ts")), cron.path).toBe(true);
    }
  });

  it("Sentry Crons watches every cron on its vercel.json schedule, and nothing else", () => {
    const monitors = Object.values(CRON_MONITORS);
    expect(Object.fromEntries(monitors.map((m) => [m.path, m.schedule]))).toEqual(schedules);
    expect(new Set(monitors.map((m) => m.slug)).size).toBe(monitors.length);
  });

  it("the email run's time limit covers the drain's budget, the last send's worst case and what runs after, and is under the 5-minute interval", () => {
    // SMTP's worst case for one send: 10 s connection + 10 s greeting + 30 s socket (lib/server/email.ts).
    const worstLastSendSeconds = 50;
    expect(emailOutboxMaxDuration).toBeGreaterThanOrEqual(DRAIN_BUDGET_MS / 1000 + worstLastSendSeconds + 20);
    expect(emailOutboxMaxDuration).toBeLessThan(5 * 60);
    // Sentry counts a run as failed past its max runtime: never before the function's own limit.
    expect(CRON_MONITORS.emailOutbox.maxRuntime * 60).toBeGreaterThanOrEqual(emailOutboxMaxDuration);
  });
});
