import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SHARE_METHODS } from "@/lib/api/types";
import { adminGetShareCounts, recordEventShare } from "@/lib/server/handlers/event-shares";
import { SITE_URL, TestApi } from "./helpers/api";
import { approvedOrganiser, publishedEvent, signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

/** The app on a database that doesn't have 20270102000000_event_share_counts.sql yet: sharing works, uncounted. */

const MIGRATION = "20270102000000_event_share_counts.sql";

let api: TestApi;
let applyMissing: () => Promise<void>;
let admin: { token: string };
let eventId: string;
let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
  const testDb = await createTestDb({ without: MIGRATION });
  applyMissing = testDb.applyMissing;
  api = new TestApi(testDb.db);
  admin = await signUpAdmin(api);
  const host = await approvedOrganiser(api, admin);
  eventId = (await publishedEvent(api, host, admin)).eventId;
}, 120_000);

afterAll(() => {
  vi.restoreAllMocks();
});

const share = (method = "copy_link", id = eventId) =>
  api.send(
    recordEventShare,
    new Request(`${SITE_URL}/api/events/${id}/shares`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "Mozilla/5.0 (Macintosh) Safari/605.1.15" },
      body: JSON.stringify({ method }),
    }),
    { eventId: id },
  );

describe("before the migration", () => {
  it("a share is a quiet 204, counted nowhere, with one warning and no error", async () => {
    error.mockClear();
    for (let i = 0; i < 3; i++) expect((await share()).status).toBe(204);
    // Even an unknown event: there's nothing to check it against yet.
    expect((await share("copy_link", crypto.randomUUID())).status).toBe(204);
    expect(error).not.toHaveBeenCalled();
    expect(warn.mock.calls.map((call: unknown[]) => String(call[0])).filter((m: string) => m.includes("event_share_counts"))).toHaveLength(1);
    // A bad method is still a 400: the API's own check doesn't need the table.
    expect((await share("carrier_pigeon")).status).toBe(400);
  });

  it("the admin report says nothing is counted yet, without failing", async () => {
    const res = await api.call(adminGetShareCounts, { token: admin.token });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ available: false, countedSince: null, eventCount: 0, events: [] });
    expect(res.body.totals.byMethod).toHaveLength(SHARE_METHODS.length);
  });
});

describe("after the migration", () => {
  it("counts, and the report has it", async () => {
    await applyMissing();
    expect((await share("story_download")).status).toBe(204);
    expect((await share("copy_link", crypto.randomUUID())).status).toBe(404);
    const res = await api.call(adminGetShareCounts, { token: admin.token });
    expect(res.body).toMatchObject({ available: true, eventCount: 1, totals: { allTime: 1, last30Days: 1 } });
  });
});
