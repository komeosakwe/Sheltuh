import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { currentNewsletterConsent } from "@/lib/newsletter";
import {
  confirmNewsletter,
  getMyNewsletter,
  putMyNewsletter,
  runNewsletterCron,
  subscribeToNewsletter,
} from "@/lib/server/handlers/newsletter";
import { resetNewsletterWarnings } from "@/lib/server/newsletter";
import { CRON_SECRET, TestApi } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

// The new app on the old schema: deployed before 20261221000000_newsletter.sql
// is applied (the documented order is the reverse, but a deploy window or a
// database rollback can produce it). Every weekly email route answers 503
// `newsletter_unavailable` and the cron answers zeros, warning once; nothing
// else breaks. The old schema is the real one with what that migration added
// taken away again (a throwaway test database).

let api: TestApi;
let warn: MockInstance;
let member: { token: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  api = new TestApi(testDb.db);
  member = await api.signUp();
  await api.db.query(`drop function private.purge_newsletter_data()`);
  await api.db.query(`drop function private.finish_newsletter_sync(uuid, uuid, integer, text, text, integer, boolean, boolean, boolean)`);
  await api.db.query(`drop function private.claim_newsletter_syncs(integer, uuid)`);
  await api.db.query(`drop function private.confirm_newsletter_subscription(text)`);
  await api.db.query(`drop function private.request_newsletter_confirmation(text, text, text, text, interval)`);
  await api.db.query(`drop function private.set_newsletter_subscription(text, uuid, boolean, text, text, text, timestamptz, boolean)`);
  await api.db.query(`drop table private.newsletter_confirmations, private.newsletter_consents, private.newsletter_subscribers`);
  await api.db.query(`drop function private.newsletter_consents_append_only()`);
});

beforeEach(() => {
  resetNewsletterWarnings();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("before the migration is applied", () => {
  it("the footer, confirm, GET and PUT answer 503 newsletter_unavailable", async () => {
    const responses = [
      await api.call(subscribeToNewsletter, {
        body: { email: "fan@example.com", consentVersion: currentNewsletterConsent("footer").version },
      }),
      await api.call(confirmNewsletter, { body: { token: "A".repeat(43) } }),
      await api.call(getMyNewsletter, { token: member.token }),
      await api.call(putMyNewsletter, {
        token: member.token,
        method: "PUT",
        body: { subscribed: true, consentVersion: currentNewsletterConsent("settings").version },
      }),
    ];
    for (const res of responses) {
      expect(res.status).toBe(503);
      expect(res.body.code).toBe("newsletter_unavailable");
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
    // Warned once for the process, naming the migration.
    expect(warn.mock.calls.filter(([line]) => String(line).includes("20261221000000_newsletter.sql"))).toHaveLength(1);
  });

  it("the cron answers zeros and warns once", async () => {
    for (let i = 0; i < 2; i++) {
      const res = await api.call(runNewsletterCron, { token: CRON_SECRET });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ claimed: 0, synced: 0, retrying: 0, rejected: 0, overdueUnsubscribes: 0, configured: true });
    }
    expect(warn.mock.calls.filter(([line]) => String(line).includes("20261221000000_newsletter.sql"))).toHaveLength(1);
    expect(api.newsletter!.calls).toEqual([]);
  });

  it("validation still comes first (400), and other errors aren't mistaken for a missing schema", async () => {
    const res = await api.call(subscribeToNewsletter, { body: { email: "nope", consentVersion: "x" } });
    expect(res.status).toBe(400);
  });
});
