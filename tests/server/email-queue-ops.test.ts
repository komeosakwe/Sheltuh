import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EVENT_REMINDER_FROM_HOUR, parseEventReminderFromHour } from "@/lib/server/deps";
import { anyEmailJobDue } from "@/lib/server/email-outbox";
import {
  BULK_EMAIL_OVERDUE_AFTER_MINUTES,
  checkEmailQueueOverdue,
  EMAIL_OVERDUE_AFTER_MINUTES,
  runEmailOutboxCron,
} from "@/lib/server/handlers/email-outbox";
import type { EventRecord } from "@/lib/server/types";
import { CRON_SECRET, SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, insertOrder, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/**
 * The email cron every 5 minutes (vercel.json): the reminder hour, the cheap
 * "anything due?" probe, and the overdue check that reports to Sentry
 * (lib/server/monitoring.ts, replaced by spies here).
 */
const sentry = vi.hoisted(() => {
  const scope = { setTag: vi.fn(), setContext: vi.fn(), setLevel: vi.fn(), setFingerprint: vi.fn(), setExtras: vi.fn() };
  return {
    started: true,
    scope,
    captureException: vi.fn(),
    captureMessage: vi.fn(),
    flush: vi.fn(async () => true),
    withMonitor: vi.fn(<T>(_slug: string, callback: () => T) => callback()),
    isInitialized: vi.fn(() => true),
  };
});

vi.mock("@sentry/nextjs", () => ({
  isInitialized: () => sentry.isInitialized() && sentry.started,
  withScope: (callback: (scope: typeof sentry.scope) => void) => callback(sentry.scope),
  captureException: sentry.captureException,
  captureMessage: sentry.captureMessage,
  flush: sentry.flush,
  withMonitor: sentry.withMonitor,
}));

let api: TestApi;
let reset: () => Promise<void>;
let event: EventRecord;

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  vi.stubEnv("SENTRY_DSN", "https://key@o1.ingest.sentry.io/2");
  await reset();
  api = new TestApi(api.db);
  const admin = await signUpAdmin(api);
  const organiser = await approvedOrganiser(api, admin);
  event = await publishedEvent(api, organiser, admin);
  // Setup's own emails (the review email) are not what these tests are about.
  await api.db.query(`delete from private.email_outbox`);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

const cronRequest = () =>
  new Request(`${SITE_URL}/api/cron/email-outbox`, { headers: { authorization: `Bearer ${CRON_SECRET}` } });

/** A ticket email job for a new paid order, due `minutesAgo` minutes ago. */
async function ticketJob(minutesAgo: number, status: "pending" | "sending" = "pending"): Promise<string> {
  const orderId = await insertOrder(api, event, "fan@example.com", "paid");
  const [row] = await api.db.query<{ id: string }>(
    `insert into private.email_outbox (kind, order_id, status, next_attempt_at, lease_expires_at, lease_token, attempts)
     values ('ticket_email', $1, $2, now() - make_interval(mins => $3),
             case when $2 = 'sending' then now() - make_interval(mins => $3) end,
             case when $2 = 'sending' then gen_random_uuid() end,
             case when $2 = 'sending' then 1 else 0 end)
     returning id::text`,
    [orderId, status, minutesAgo],
  );
  return row.id;
}

describe("EVENT_REMINDER_FROM_HOUR", () => {
  it("defaults to 8 (tomorrow's reminders from 8 am in the event's zone), and takes a whole hour from 0 to 23", () => {
    expect(DEFAULT_EVENT_REMINDER_FROM_HOUR).toBe(8);
    expect(parseEventReminderFromHour(undefined)).toEqual({ hour: 8, invalid: false });
    expect(parseEventReminderFromHour("  ")).toEqual({ hour: 8, invalid: false });
    expect(parseEventReminderFromHour("0")).toEqual({ hour: 0, invalid: false });
    expect(parseEventReminderFromHour(" 9 ")).toEqual({ hour: 9, invalid: false });
    expect(parseEventReminderFromHour("23")).toEqual({ hour: 23, invalid: false });
    for (const bad of ["24", "-1", "8.5", "eight", "08:00"]) {
      expect(parseEventReminderFromHour(bad), bad).toEqual({ hour: 8, invalid: true });
    }
  });

  it("is what the cron passes to private.queue_event_reminders", async () => {
    const calls: unknown[][] = [];
    const watching = new TestApi({
      query: async (text, params) => {
        if (/select private\.queue_event_reminders/.test(text)) calls.push(params ?? []);
        return api.db.query(text, params);
      },
    });
    watching.eventReminderFromHour = 8;
    expect((await watching.send(runEmailOutboxCron, cronRequest())).status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toBe(8);
  });
});

describe("anyEmailJobDue", () => {
  it("is false with nothing due, true for a due job or a lease that ran out, false for a job due later", async () => {
    expect(await anyEmailJobDue(api)).toBe(false);
    const later = await insertOrder(api, event, "fan@example.com", "paid");
    await api.db.query(
      `insert into private.email_outbox (kind, order_id, next_attempt_at) values ('ticket_email', $1, now() + interval '1 minute')`,
      [later],
    );
    expect(await anyEmailJobDue(api)).toBe(false);
    await ticketJob(0, "sending");
    expect(await anyEmailJobDue(api)).toBe(true);
    await api.db.query(`delete from private.email_outbox`);
    await ticketJob(0);
    expect(await anyEmailJobDue(api)).toBe(true);
  });
});

describe("checkEmailQueueOverdue", () => {
  it("counts a job due more than 15 minutes ago, or whose lease ran out that long ago; nothing sooner", async () => {
    expect(EMAIL_OVERDUE_AFTER_MINUTES).toBe(15);
    expect(await checkEmailQueueOverdue(api)).toBeNull();
    await ticketJob(10);
    await ticketJob(14, "sending");
    expect(await checkEmailQueueOverdue(api)).toBeNull();

    await ticketJob(20);
    await ticketJob(40, "sending");
    const overdue = await checkEmailQueueOverdue(api);
    expect(overdue).toMatchObject({ transactional: 2, bulk: 0 });
    expect(overdue!.oldestSeconds).toBeGreaterThanOrEqual(40 * 60 - 5);
    expect(overdue!.oldestSeconds).toBeLessThan(41 * 60);
  });

  it("gives bulk kinds (reminders, messages to ticket holders) two hours: a big event's burst takes several runs", async () => {
    expect(BULK_EMAIL_OVERDUE_AFTER_MINUTES).toBe(120);
    // A reminder job stands on its own record; build one by hand, due an hour ago, then three hours ago.
    const orderId = await insertOrder(api, event, "fan@example.com", "paid");
    const [reminder] = await api.db.query<{ id: string }>(
      `insert into private.event_reminders (event_id, order_id, recipient_hash) values ($1, $2, repeat('a', 64)) returning id::text`,
      [event.eventId, orderId],
    );
    await api.db.query(
      `insert into private.email_outbox (kind, reminder_id, next_attempt_at) values ('event_reminder', $1::uuid, now() - interval '60 minutes')`,
      [reminder.id],
    );
    expect(await checkEmailQueueOverdue(api)).toBeNull();
    await api.db.query(`update private.email_outbox set next_attempt_at = now() - interval '3 hours' where kind = 'event_reminder'`);
    expect(await checkEmailQueueOverdue(api)).toMatchObject({ transactional: 0, bulk: 1 });
  });

  it("never fails the run: a database error is logged with its SQLSTATE only", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = {
      db: {
        query: async () => {
          throw Object.assign(new Error("timeout for fan@example.com"), { code: "57014" });
        },
      },
    };
    expect(await checkEmailQueueOverdue(failing)).toBeNull();
    expect(error).toHaveBeenCalledWith("Email outbox cron: checking for overdue jobs failed (SQLSTATE 57014).");
  });
});

describe("the cron reports an overdue queue to Sentry", () => {
  /** The real database, except the overdue check answers `overdue`. */
  function withOverdue(overdue: { transactional: number; bulk: number; oldest_seconds: number | null }) {
    return new TestApi({
      query: async (text, params) => {
        if (/with late as/.test(text)) return [overdue] as never;
        return api.db.query(text, params);
      },
    });
  }

  it("after a run that worked through due jobs and left some overdue: one 'Email queue overdue' issue with the counts", async () => {
    await ticketJob(0);
    const cron = withOverdue({ transactional: 3, bulk: 1, oldest_seconds: 1800 });
    const res = await cron.send(runEmailOutboxCron, cronRequest());
    expect(res.status).toBe(200);
    expect(res.body.claimed).toBe(1);
    expect(sentry.captureMessage).toHaveBeenCalledWith("Email queue overdue");
    expect(sentry.scope.setFingerprint).toHaveBeenCalledWith(["email-queue-overdue"]);
    expect(sentry.scope.setExtras).toHaveBeenCalledWith({ transactional: 3, bulk: 1, oldestSeconds: 1800 });
  });

  it("not when nothing is overdue, and with nothing due it doesn't even look", async () => {
    await ticketJob(0);
    expect((await withOverdue({ transactional: 0, bulk: 0, oldest_seconds: null }).send(runEmailOutboxCron, cronRequest())).status).toBe(
      200,
    );
    expect(sentry.captureMessage).not.toHaveBeenCalled();

    let looked = false;
    const idle = new TestApi({
      query: async (text, params) => {
        if (/with late as/.test(text)) looked = true;
        return api.db.query(text, params);
      },
    });
    expect((await idle.send(runEmailOutboxCron, cronRequest())).status).toBe(200);
    expect(looked).toBe(false);
    expect(sentry.captureMessage).not.toHaveBeenCalled();
  });

  it("checks in with Sentry Crons as the email-outbox monitor, every 5 minutes", async () => {
    expect((await api.send(runEmailOutboxCron, cronRequest())).status).toBe(200);
    expect(sentry.withMonitor).toHaveBeenCalledWith(
      "email-outbox",
      expect.any(Function),
      expect.objectContaining({ schedule: { type: "crontab", value: "*/5 * * * *" } }),
    );
  });

  it("a 401 (no cron secret) never checks in", async () => {
    const res = await api.send(runEmailOutboxCron, new Request(`${SITE_URL}/api/cron/email-outbox`));
    expect(res.status).toBe(401);
    expect(sentry.withMonitor).not.toHaveBeenCalled();
  });
});
