import { createHash } from "node:crypto";
import postgres from "postgres";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { currentNewsletterConsent, NEWSLETTER_CONSENTS } from "@/lib/newsletter";
import type { EmailMessage } from "@/lib/server/email";
import {
  confirmNewsletter,
  getMyNewsletter,
  NEWSLETTER_LIMITS,
  putMyNewsletter,
  runNewsletterCron,
  subscribeToNewsletter,
} from "@/lib/server/handlers/newsletter";
import { resetNewsletterWarnings, runNewsletterSync } from "@/lib/server/newsletter";
import {
  NEWSLETTER_CONFIRM_BUTTON,
  NEWSLETTER_CONFIRM_SUBJECT,
  NEWSLETTER_IGNORE_LINE,
} from "@/lib/server/newsletter-email";
import { CRON_SECRET, FakeNewsletterProvider, SITE_URL, TestApi } from "./helpers/api";
import { createTestDb } from "./helpers/test-db";

// The weekly "what's on" email: docs/architecture.md, "Weekly email (beehiiv)";
// supabase/migrations/20261221000000_newsletter.sql.

let api: TestApi;
let reset: () => Promise<void>;
let serverUrl: string | undefined;
let logs: MockInstance[];

const FOOTER = currentNewsletterConsent("footer");
const SETTINGS = currentNewsletterConsent("settings");
const WEB_SIGNUP = currentNewsletterConsent("web_signup");
const APP_SIGNUP = currentNewsletterConsent("app_signup");
const IP = "203.0.113.7";

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  serverUrl = testDb.url;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  resetNewsletterWarnings();
  logs = (["info", "warn", "error", "log"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const sha256 = (token: string) => createHash("sha256").update(token, "utf8").digest("hex");

/** Every console line written so far, as one string per call. */
function logged(): string[] {
  return logs.flatMap((spy) => spy.mock.calls.map((args) => args.map(String).join(" ")));
}

function footer(email: string, extra: Record<string, unknown> = {}, ip = IP) {
  return api.call(subscribeToNewsletter, {
    body: { email, consentVersion: FOOTER.version, ...extra },
    headers: { "x-forwarded-for": ip },
  });
}

function sentEmails(): EmailMessage[] {
  return api.sendEmail.mock.calls.map(([message]) => message);
}

/** The token in the newest confirmation email's link. */
function tokenFrom(message: EmailMessage): string {
  const match = /\/newsletter\/confirm#token=([A-Za-z0-9_-]{43})/.exec(message.text);
  if (!match) throw new Error("no confirmation link");
  return match[1];
}

async function footerToken(email: string): Promise<string> {
  const res = await footer(email);
  expect(res.status).toBe(202);
  await api.runDeferred();
  return tokenFrom(sentEmails().at(-1)!);
}

const confirm = (token: string) => api.call(confirmNewsletter, { body: { token } });

async function subscriber(email: string) {
  const [row] = await api.db.query<{
    id: string;
    email: string;
    status: string;
    source: string;
    version: number;
    synced_version: number;
    sync_attempts: number;
    provider_contacted: boolean;
    provider_subscribed: boolean;
    reactivated_version: number;
    welcome_requested: boolean;
    next_sync_at: Date | null;
    last_sync_error: string | null;
    lease_token: string | null;
  }>(`select * from private.newsletter_subscribers where lower(email) = lower($1)`, [email]);
  return row;
}

async function consents(email: string) {
  return api.db.query<{
    user_id: string | null;
    action: string;
    source: string;
    consent_version: string | null;
    consent_text: string | null;
    consented_at: Date;
    confirmed_at: Date | null;
  }>(
    `select c.* from private.newsletter_consents c join private.newsletter_subscribers s on s.id = c.subscriber_id
      where lower(s.email) = lower($1) order by c.id`,
    [email],
  );
}

async function makeDue(email: string) {
  await api.db.query(`update private.newsletter_subscribers set next_sync_at = now() where lower(email) = lower($1)`, [email]);
}

const cron = () => api.call(runNewsletterCron, { token: CRON_SECRET });

describe("the footer: our own double opt-in", () => {
  it("answers 202, emails a link after the response, and subscribes nobody until the link is confirmed", async () => {
    const res = await footer("fan@example.com");
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: "confirmation_sent", expiresInHours: 72 });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    // Nothing sent before the response.
    expect(api.sendEmail).not.toHaveBeenCalled();
    await api.runDeferred();
    const [message] = sentEmails();
    expect(message.to).toBe("fan@example.com");
    expect(message.subject).toBe(NEWSLETTER_CONFIRM_SUBJECT);
    expect(message.subject).toBe("Confirm your weekly what's on email");
    expect(message.text).toContain(`${NEWSLETTER_CONFIRM_BUTTON}: ${SITE_URL}/newsletter/confirm#token=`);
    expect(message.text).toContain(NEWSLETTER_IGNORE_LINE);
    expect(NEWSLETTER_IGNORE_LINE).toBe("Didn't ask for this? Ignore this email and we won't send you anything.");
    expect(message.html).toContain(">Confirm</a>");
    expect(message.text).toContain("72 hours");
    // Only the token's hash is stored, with the wording the person saw.
    const token = tokenFrom(message);
    const [link] = await api.db.query<{ token_hash: string; consent_version: string; consent_text: string; hours: number }>(
      `select token_hash, consent_version, consent_text,
              round(extract(epoch from expires_at - created_at) / 3600)::int as hours
         from private.newsletter_confirmations`,
    );
    expect(link).toEqual({ token_hash: sha256(token), consent_version: FOOTER.version, consent_text: FOOTER.text, hours: 72 });
    expect(await subscriber("fan@example.com")).toBeUndefined();
    expect(api.newsletter!.calls).toEqual([]);
  });

  it("confirming subscribes the address with the link's wording, and syncs it to beehiiv after the response", async () => {
    const token = await footerToken("Fan@Example.com");
    const res = await confirm(token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "subscribed" });
    expect(res.headers.get("cache-control")).toBe("private, no-store");

    const [consent] = await consents("fan@example.com");
    const [link] = await api.db.query<{ created_at: Date; used_at: Date | null }>(
      `select created_at, used_at from private.newsletter_confirmations`,
    );
    expect(consent).toMatchObject({
      user_id: null,
      action: "subscribe",
      source: "footer",
      consent_version: FOOTER.version,
      consent_text: FOOTER.text,
    });
    // Consent was given when the link was asked for; confirmed when it was pressed.
    expect(new Date(consent.consented_at).getTime()).toBe(new Date(link.created_at).getTime());
    expect(consent.confirmed_at).not.toBeNull();
    expect(link.used_at).not.toBeNull();

    expect(api.newsletter!.calls).toEqual([]);
    await api.runDeferred();
    expect(api.newsletter!.calls).toEqual([
      { op: "subscribe", email: "Fan@Example.com", options: { source: "footer", reactivate: true, welcome: true } },
    ]);
    const row = await subscriber("fan@example.com");
    expect(row).toMatchObject({ status: "subscribed", source: "footer", version: 1, synced_version: 1, next_sync_at: null, lease_token: null });
  });

  it("gives the same 202 for an address already subscribed (and emails it), and stops emailing after 3 links a day per person", async () => {
    await confirm(await footerToken("fan@gmail.com"));
    api.sendEmail.mockClear();
    // Already subscribed: the same answer, and the link is sent anyway.
    expect((await footer("fan@gmail.com")).status).toBe(202);
    await api.runDeferred();
    expect(sentEmails()).toHaveLength(1);
    // The same person by the normalised address (Gmail dots, +tag): a third link today, then none.
    expect((await footer("f.an+news@gmail.com")).status).toBe(202);
    await api.runDeferred();
    expect(sentEmails()).toHaveLength(2);
    const capped = await footer("fan@googlemail.com");
    expect(capped.status).toBe(202);
    expect(capped.body).toEqual({ status: "confirmation_sent", expiresInHours: 72 });
    await api.runDeferred();
    expect(sentEmails()).toHaveLength(2);
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.newsletter_confirmations`);
    expect(n).toBe(NEWSLETTER_LIMITS.addressDaily);
  });

  it("a filled honeypot gets the same 202, with nothing stored, looked up or sent", async () => {
    const res = await footer("bot@example.org", { nl_hp: "https://spam.example" });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ status: "confirmation_sent", expiresInHours: 72 });
    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
    expect(api.mailDomainLookups).toEqual([]);
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.newsletter_confirmations`);
    expect(n).toBe(0);
    // An empty honeypot is a person.
    expect((await footer("person@example.org", { nl_hp: "" })).status).toBe(202);
    await api.runDeferred();
    expect(api.sendEmail).toHaveBeenCalledTimes(1);
  });

  it("validates the address and the consent version (a footer version only)", async () => {
    const bad = await footer("not an email");
    expect(bad.status).toBe(400);
    expect(bad.body.fieldErrors).toEqual({ email: "Enter a valid email address." });

    for (const consentVersion of [undefined, "", "footer-1999-01", SETTINGS.version, WEB_SIGNUP.version, 42, "__proto__", "constructor"]) {
      const res = await api.call(subscribeToNewsletter, { body: { email: "fan@example.com", consentVersion } });
      expect([consentVersion, res.status]).toEqual([consentVersion, 400]);
      expect(Object.keys(res.body.fieldErrors)).toEqual(["consentVersion"]);
    }

    const typo = await footer("fan@gmial.com");
    expect(typo.status).toBe(400);
    expect(typo.body).toMatchObject({ code: "email_typo", suggestion: "fan@gmail.com", fieldErrors: { email: expect.any(String) } });

    api.mailDomainAnswers.set("nomail.example.net", "no_mail");
    const noMail = await footer("fan@nomail.example.net");
    expect(noMail.status).toBe(400);
    expect(noMail.body.code).toBe("email_no_mail");

    await api.runDeferred();
    expect(api.sendEmail).not.toHaveBeenCalled();
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.newsletter_confirmations`);
    expect(n).toBe(0);
  });

  it("limits each client to 10 sign-ups an hour (429 rate_limited, Retry-After), counting every attempt", async () => {
    for (let i = 0; i < NEWSLETTER_LIMITS.clientHourly.hits; i++) {
      expect((await footer(`fan${i}@example.com`, i % 2 ? { nl_hp: "x" } : {})).status).toBe(202);
    }
    const refused = await footer("one-more@example.com");
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe("rate_limited");
    expect(refused.headers.get("retry-after")).toBe("3600");
    // Another client isn't affected.
    expect((await footer("one-more@example.com", {}, "198.51.100.4")).status).toBe(202);
  });

  it("answers 503 newsletter_busy for everyone once the platform's hourly (20) or daily (100) cap is used, recording nothing", async () => {
    // The links share the Workspace SMTP quota with ticket emails: kept small.
    expect(NEWSLETTER_LIMITS.platformHourly.hits).toBe(20);
    expect(NEWSLETTER_LIMITS.platformDaily.hits).toBe(100);
    // One short of the hourly cap (the SQL's number is the constant's): one more link, then none.
    await api.db.query(
      `insert into private.platform_rate_limits (bucket, window_started_at, hits) values ('newsletter_links_hour', now(), $1)`,
      [NEWSLETTER_LIMITS.platformHourly.hits - 1],
    );
    expect((await footer("first@example.com")).status).toBe(202);
    const hourly = await footer("fan@example.com");
    expect(hourly.status).toBe(503);
    expect(hourly.body.code).toBe("newsletter_busy");
    expect(hourly.headers.get("retry-after")).toBe("3600");

    await api.db.query(`delete from private.platform_rate_limits`);
    await api.db.query(
      `insert into private.platform_rate_limits (bucket, window_started_at, hits) values ('newsletter_links_day', now(), $1)`,
      [NEWSLETTER_LIMITS.platformDaily.hits - 1],
    );
    expect((await footer("second@example.com")).status).toBe(202);
    const daily = await footer("fan@example.com");
    expect(daily.status).toBe(503);
    expect(daily.headers.get("retry-after")).toBe("86400");

    await api.runDeferred();
    expect(sentEmails().map((m) => m.to)).toEqual(["first@example.com", "second@example.com"]);
    const links = await api.db.query<{ email: string }>(`select email from private.newsletter_confirmations order by email`);
    expect(links.map((r) => r.email)).toEqual(["first@example.com", "second@example.com"]);
  });

  it("refuses anything but a JSON body with 415, before the client's allowance is counted", async () => {
    const body = JSON.stringify({ email: "fan@example.com", consentVersion: FOOTER.version });
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "application/jsonp", ""]) {
      const res = await api.call(subscribeToNewsletter, {
        body: { email: "fan@example.com", consentVersion: FOOTER.version },
        headers: { "content-type": type, "x-forwarded-for": IP },
      });
      expect([type, res.status]).toEqual([type, 415]);
      expect(res.body.code).toBe("unsupported_media_type");
    }
    // No Content-Type at all (a body the browser didn't type).
    const untyped = await api.send(
      subscribeToNewsletter,
      new Request(`${SITE_URL}/api/test`, { method: "POST", body: new TextEncoder().encode(body), headers: { "x-forwarded-for": IP } }),
    );
    expect(untyped.status).toBe(415);
    // A charset parameter is fine, and none of the 415s used the client's 10 an hour.
    for (let i = 0; i < NEWSLETTER_LIMITS.clientHourly.hits; i++) {
      const res = await footer(`fan${i}@example.com`, {}, IP);
      expect(res.status).toBe(202);
    }
    const charset = await api.call(subscribeToNewsletter, {
      body: { email: "x@example.com", consentVersion: FOOTER.version },
      headers: { "content-type": "application/json; charset=utf-8", "x-forwarded-for": "198.51.100.9" },
    });
    expect(charset.status).toBe(202);
    await api.runDeferred();
    expect(sentEmails().map((m) => m.to)).not.toContain("fan@example.com");
  });

  it("drops the link when the email can't be sent (the answer was already a 202), and logs no address", async () => {
    api.sendEmail.mockRejectedValueOnce(new Error("SMTP down for fan@example.com"));
    expect((await footer("fan@example.com")).status).toBe(202);
    await api.runDeferred();
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.newsletter_confirmations`);
    expect(n).toBe(0);
    expect(logged().join("\n")).not.toContain("fan@example.com");
  });

  it("refuses malformed (400), unknown (404), used (409) and expired (410) links", async () => {
    expect((await confirm("short")).status).toBe(400);
    expect((await api.call(confirmNewsletter, { body: {} })).body.fieldErrors).toHaveProperty("token");
    expect((await confirm("A".repeat(43))).status).toBe(404);

    const token = await footerToken("fan@example.com");
    expect((await confirm(token)).status).toBe(200);
    const used = await confirm(token);
    expect(used.status).toBe(409);
    expect(used.body.code).toBe("newsletter_link_used");

    const late = await footerToken("late@example.com");
    await api.db.query(`update private.newsletter_confirmations set created_at = now() - interval '73 hours', expires_at = now() - interval '1 hour'
                         where token_hash = $1`, [sha256(late)]);
    const expired = await confirm(late);
    expect(expired.status).toBe(410);
    expect(expired.body.code).toBe("newsletter_link_expired");
    expect(await subscriber("late@example.com")).toBeUndefined();
  });
});

describe("signed in: GET and PUT /api/me/newsletter", () => {
  it("needs a verified email (401 signed out, 403 unverified)", async () => {
    expect((await api.call(getMyNewsletter)).status).toBe(401);
    expect((await api.call(putMyNewsletter, { method: "PUT", body: { subscribed: false } })).status).toBe(401);
    const unverified = await api.signUp({ emailVerified: false });
    expect((await api.call(getMyNewsletter, { token: unverified.token })).status).toBe(403);
    expect(
      (await api.call(putMyNewsletter, { token: unverified.token, method: "PUT", body: { subscribed: true, consentVersion: SETTINGS.version } }))
        .status,
    ).toBe(403);
    expect(await api.db.query(`select 1 from private.newsletter_subscribers`)).toEqual([]);
  });

  it("subscribes the caller's own verified address with the version's wording and source, then syncs it", async () => {
    const member = await api.signUp({ email: "mia@example.com" });
    const before = await api.call(getMyNewsletter, { token: member.token });
    expect(before.status).toBe(200);
    expect(before.body).toEqual({ subscribed: false });
    expect(before.headers.get("cache-control")).toBe("private, no-store");

    // Anything else in the body (an email above all) is ignored: it's always the caller's own address.
    const res = await api.call(putMyNewsletter, {
      token: member.token,
      method: "PUT",
      body: { subscribed: true, consentVersion: SETTINGS.version, email: "someone-else@example.com" },
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ subscribed: true });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await subscriber("someone-else@example.com")).toBeUndefined();
    expect(await consents("mia@example.com")).toEqual([
      expect.objectContaining({
        user_id: member.userId,
        action: "subscribe",
        source: "settings",
        consent_version: SETTINGS.version,
        consent_text: SETTINGS.text,
        confirmed_at: expect.anything(),
      }),
    ]);
    expect((await api.call(getMyNewsletter, { token: member.token })).body).toEqual({ subscribed: true });

    await api.runDeferred();
    expect(api.newsletter!.calls).toEqual([
      { op: "subscribe", email: "mia@example.com", options: { source: "settings", reactivate: true, welcome: true } },
    ]);
  });

  it("records the web and app sign-up versions with their own source", async () => {
    const web = await api.signUp({ email: "web@example.com" });
    const app = await api.signUp({ email: "app@example.com" });
    for (const [who, consent] of [
      [web, WEB_SIGNUP],
      [app, APP_SIGNUP],
    ] as const) {
      const res = await api.call(putMyNewsletter, { token: who.token, method: "PUT", body: { subscribed: true, consentVersion: consent.version } });
      expect(res.status).toBe(200);
      expect((await consents(who.email))[0]).toMatchObject({ source: consent.source, consent_version: consent.version });
      expect((await subscriber(who.email)).source).toBe(consent.source);
    }
  });

  it("matches the caller's verified address ignoring case, however it subscribed (a footer confirmation included)", async () => {
    await confirm(await footerToken("MIA@Example.com"));
    const member = await api.signUp({ email: "mia@example.com" });
    expect((await api.call(getMyNewsletter, { token: member.token })).body).toEqual({ subscribed: true });
    // Never a normalised match: a +tag is another address.
    const tagged = await api.signUp({ email: "mia+x@example.com" });
    expect((await api.call(getMyNewsletter, { token: tagged.token })).body).toEqual({ subscribed: false });
  });

  it("validates: subscribed must be a boolean; subscribing needs a signed-in version (never the footer's)", async () => {
    const member = await api.signUp();
    const put = (body: unknown) => api.call(putMyNewsletter, { token: member.token, method: "PUT", body });
    for (const body of [{}, { subscribed: "yes" }, { subscribed: null }, { subscribed: 1 }]) {
      const res = await put(body);
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors).toHaveProperty("subscribed");
    }
    for (const consentVersion of [undefined, FOOTER.version, "settings-1999-01", "toString"]) {
      const res = await put({ subscribed: true, consentVersion });
      expect([consentVersion, res.status]).toEqual([consentVersion, 400]);
      expect(Object.keys(res.body.fieldErrors)).toEqual(["consentVersion"]);
    }
    expect(await api.db.query(`select 1 from private.newsletter_subscribers`)).toEqual([]);
  });

  it("subscribing an address already subscribed is a 200 that writes and syncs nothing (no version bump, no reactivation)", async () => {
    const member = await api.signUp({ email: "again@example.com" });
    const put = (body: unknown) => api.call(putMyNewsletter, { token: member.token, method: "PUT", body });
    await put({ subscribed: true, consentVersion: SETTINGS.version });
    await api.runDeferred();
    const before = await subscriber("again@example.com");
    expect(before).toMatchObject({ version: 1, synced_version: 1 });

    for (const consent of [SETTINGS, WEB_SIGNUP]) {
      const res = await put({ subscribed: true, consentVersion: consent.version });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ subscribed: true });
    }
    expect(api.deferred).toHaveLength(0);
    expect(await subscriber("again@example.com")).toMatchObject({ version: 1, synced_version: 1, next_sync_at: null });
    expect(await consents("again@example.com")).toHaveLength(1);
    expect(api.newsletter!.calls).toHaveLength(1);
    // The footer's confirmed link still records a fresh consent: it's a new, emailed opt-in.
    await confirm(await footerToken("again@example.com"));
    expect(await consents("again@example.com")).toHaveLength(2);
  });

  it("unsubscribing an address that never subscribed is a 200 that writes and syncs nothing", async () => {
    const member = await api.signUp();
    const res = await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: false } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ subscribed: false });
    expect(api.deferred).toHaveLength(0);
    expect(await api.db.query(`select 1 from private.newsletter_consents`)).toEqual([]);
  });

  it("unsubscribes (consent row, beehiiv told), and a resubscribe is reactivated without a second welcome", async () => {
    const member = await api.signUp({ email: "sam@example.com" });
    const put = (body: unknown) => api.call(putMyNewsletter, { token: member.token, method: "PUT", body });
    await put({ subscribed: true, consentVersion: SETTINGS.version });
    await api.runDeferred();

    const off = await put({ subscribed: false });
    expect(off.body).toEqual({ subscribed: false });
    await api.runDeferred();
    expect((await consents("sam@example.com")).map((c) => [c.action, c.source, c.consent_version, c.confirmed_at === null])).toEqual([
      ["subscribe", "settings", SETTINGS.version, false],
      ["unsubscribe", "settings", null, true],
    ]);
    expect((await api.call(getMyNewsletter, { token: member.token })).body).toEqual({ subscribed: false });

    await put({ subscribed: true, consentVersion: SETTINGS.version });
    await api.runDeferred();
    expect(api.newsletter!.calls).toEqual([
      { op: "subscribe", email: "sam@example.com", options: { source: "settings", reactivate: true, welcome: true } },
      { op: "unsubscribe", email: "sam@example.com" },
      { op: "subscribe", email: "sam@example.com", options: { source: "settings", reactivate: true, welcome: false } },
    ]);
    expect(await subscriber("sam@example.com")).toMatchObject({ status: "subscribed", version: 3, synced_version: 3 });
  });

  it("limits each account to 10 calls an hour (429 rate_limited, Retry-After)", async () => {
    expect(NEWSLETTER_LIMITS.accountHourly.hits).toBe(10);
    const member = await api.signUp();
    for (let i = 0; i < NEWSLETTER_LIMITS.accountHourly.hits; i++) {
      const res = await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: i % 2 === 0, consentVersion: SETTINGS.version } });
      expect(res.status).toBe(200);
    }
    const refused = await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: false } });
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe("rate_limited");
    expect(refused.headers.get("retry-after")).toBe("3600");
  });
});

describe("the sync worker and the cron", () => {
  async function subscribeAs(email: string, consent = SETTINGS) {
    const member = await api.signUp({ email });
    await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: true, consentVersion: consent.version } });
    return member;
  }

  it("the cron needs the secret, and answers counts only", async () => {
    expect((await api.call(runNewsletterCron)).status).toBe(401);
    expect((await api.call(runNewsletterCron, { token: "wrong" })).status).toBe(401);
    await subscribeAs("a@example.com");
    await subscribeAs("b@example.com");
    api.deferred.length = 0;
    const res = await cron();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({ claimed: 2, synced: 2, retrying: 0, rejected: 0, overdueUnsubscribes: 0, configured: true });
    // Nothing left: a second run claims nothing.
    expect((await cron()).body).toMatchObject({ claimed: 0, synced: 0 });
  });

  it("without a provider, records consent, claims nothing, leaves rows due and warns once naming the variables", async () => {
    api.newsletter = undefined;
    await subscribeAs("a@example.com");
    await api.runDeferred();
    const res = await cron();
    expect(res.body).toEqual({ claimed: 0, synced: 0, retrying: 0, rejected: 0, overdueUnsubscribes: 0, configured: false });
    await cron();
    const warnings = logged().filter((line) => line.includes("BEEHIIV_API_KEY and BEEHIIV_PUBLICATION_ID"));
    expect(warnings).toHaveLength(1);
    expect(await subscriber("a@example.com")).toMatchObject({ synced_version: 0, version: 1, provider_contacted: false, lease_token: null });

    // Configured later: the queue goes.
    api.newsletter = new FakeNewsletterProvider();
    expect((await cron()).body).toMatchObject({ claimed: 1, synced: 1, configured: true });
  });

  it("an unsubscribe of an address beehiiv never got is recorded as synced, with no call", async () => {
    api.newsletter = undefined;
    const member = await subscribeAs("quiet@example.com");
    await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: false } });
    api.newsletter = new FakeNewsletterProvider();
    expect((await cron()).body).toMatchObject({ claimed: 1, synced: 1 });
    expect(api.newsletter.calls).toEqual([]);
    expect(await subscriber("quiet@example.com")).toMatchObject({ status: "unsubscribed", version: 2, synced_version: 2, next_sync_at: null });
  });

  it("retries with back-off (5 min, 30 min, …), honours a longer Retry-After, and asks for neither reactivation nor the welcome on a retry", async () => {
    await subscribeAs("retry@example.com");
    const provider = api.newsletter!;
    provider.next.push({ ok: false, kind: "retry", code: "timeout" });
    await api.runDeferred();
    let row = await subscriber("retry@example.com");
    expect(row).toMatchObject({ sync_attempts: 1, last_sync_error: "timeout", synced_version: 0, lease_token: null });
    const minutes = async () => {
      const [{ m }] = await api.db.query<{ m: number }>(
        `select round(extract(epoch from next_sync_at - now()) / 60)::int as m from private.newsletter_subscribers`,
      );
      return m;
    };
    expect(await minutes()).toBe(5);
    // Not due yet: the cron leaves it.
    expect((await cron()).body.claimed).toBe(0);

    await makeDue("retry@example.com");
    provider.next.push({ ok: false, kind: "retry", code: "server_error" });
    expect((await cron()).body).toMatchObject({ claimed: 1, retrying: 1 });
    expect(await minutes()).toBe(30);

    await makeDue("retry@example.com");
    provider.next.push({ ok: false, kind: "retry", code: "rate_limited", retryAfterSeconds: 4 * 3600 });
    await cron();
    expect(await minutes()).toBe(240); // longer than the 2 hours the third attempt would wait

    await makeDue("retry@example.com");
    expect((await cron()).body).toMatchObject({ claimed: 1, synced: 1 });
    // The first call timed out: it may have reached beehiiv, so neither flag is asked for again.
    expect(provider.calls.map((c) => (c.op === "subscribe" ? c.options.reactivate : null))).toEqual([true, false, false, false]);
    expect(provider.calls.map((c) => (c.op === "subscribe" ? c.options.welcome : null))).toEqual([true, false, false, false]);
    row = await subscriber("retry@example.com");
    expect(row).toMatchObject({ synced_version: 1, next_sync_at: null, last_sync_error: null });
  });

  it("gives the first-attempt flags back when beehiiv answered without acting (429, 401/403/404), so the next attempt asks again", async () => {
    await subscribeAs("unsent@example.com");
    const provider = api.newsletter!;
    provider.next.push({ ok: false, kind: "retry", code: "rate_limited", unsent: true }, { ok: false, kind: "config", code: "provider_auth" });
    await api.runDeferred();
    expect(await subscriber("unsent@example.com")).toMatchObject({ reactivated_version: 0, welcome_requested: false, sync_attempts: 1 });
    await makeDue("unsent@example.com");
    await cron();
    await makeDue("unsent@example.com");
    expect((await cron()).body).toMatchObject({ claimed: 1, synced: 1 });
    expect(provider.calls.map((c) => (c.op === "subscribe" ? [c.options.reactivate, c.options.welcome] : null))).toEqual([
      [true, true],
      [true, true],
      [true, true],
    ]);
    expect(await subscriber("unsent@example.com")).toMatchObject({ reactivated_version: 1, welcome_requested: true, provider_subscribed: true });
  });

  it("a call beehiiv took whose outcome was never recorded: the retry after the lease lapses asks for neither reactivation nor the welcome", async () => {
    await subscribeAs("lostfinish@example.com");
    api.deferred.length = 0;
    // The database fails just as the outcome is recorded (once).
    let failed = false;
    const db = {
      query: <T,>(text: string, params?: unknown[]) => {
        if (!failed && text.includes("finish_newsletter_sync")) {
          failed = true;
          return Promise.reject(new Error("connection terminated"));
        }
        return api.db.query<T>(text, params);
      },
    };
    const summary = await runNewsletterSync({ ...api.deps, db });
    expect(summary).toMatchObject({ claimed: 1, synced: 0, retrying: 1 });
    expect(failed).toBe(true);
    // Still leased, nothing recorded; the lease lapses and a later run takes it again.
    expect(await subscriber("lostfinish@example.com")).toMatchObject({ synced_version: 0, sync_attempts: 0, provider_subscribed: false });
    expect((await cron()).body.claimed).toBe(0);
    await api.db.query(`update private.newsletter_subscribers set lease_expires_at = now() - interval '1 second'`);
    expect((await cron()).body).toMatchObject({ claimed: 1, synced: 1 });
    expect(api.newsletter!.calls).toEqual([
      { op: "subscribe", email: "lostfinish@example.com", options: { source: "settings", reactivate: true, welcome: true } },
      { op: "subscribe", email: "lostfinish@example.com", options: { source: "settings", reactivate: false, welcome: false } },
    ]);
    expect(await subscriber("lostfinish@example.com")).toMatchObject({ synced_version: 1, provider_subscribed: true, next_sync_at: null });
  });

  it("a 404 on an unsubscribe is done only if beehiiv never accepted a subscribe of the row; otherwise it's retried as not_found", async () => {
    // beehiiv accepted the subscribe, then answers 404 to the unsubscribe: something's wrong, so it's retried.
    const member = await subscribeAs("gone@example.com");
    await api.runDeferred();
    expect(await subscriber("gone@example.com")).toMatchObject({ provider_subscribed: true });
    await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: false } });
    api.newsletter!.next.push({ ok: false, kind: "missing", code: "not_found" });
    await api.runDeferred();
    const row = await subscriber("gone@example.com");
    expect(row).toMatchObject({ status: "unsubscribed", version: 2, synced_version: 1, sync_attempts: 1, last_sync_error: "not_found" });
    expect(row.next_sync_at).not.toBeNull();

    // A subscribe was claimed but beehiiv never accepted it (rejected): its 404 means there's nothing to undo.
    const other = await subscribeAs("never@example.com");
    api.newsletter!.next.push({ ok: false, kind: "rejected", code: "invalid_request" });
    await api.runDeferred();
    await api.call(putMyNewsletter, { token: other.token, method: "PUT", body: { subscribed: false } });
    api.newsletter!.next.push({ ok: false, kind: "missing", code: "not_found" });
    await api.runDeferred();
    expect(await subscriber("never@example.com")).toMatchObject({
      provider_contacted: true,
      provider_subscribed: false,
      synced_version: 2,
      next_sync_at: null,
      last_sync_error: null,
    });
  });

  it("stops a subscribe beehiiv rejects (400/422) until the next action; never stops an unsubscribe", async () => {
    const member = await subscribeAs("bad@example.com");
    api.newsletter!.next.push({ ok: false, kind: "rejected", code: "invalid_request" });
    await api.runDeferred();
    expect(await subscriber("bad@example.com")).toMatchObject({ next_sync_at: null, last_sync_error: "invalid_request", synced_version: 0 });
    expect((await cron()).body.claimed).toBe(0);

    // An unsubscribe after a claimed subscribe is sent, and a rejection of it is retried.
    await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: false } });
    api.newsletter!.next.push({ ok: false, kind: "rejected", code: "invalid_request" });
    await api.runDeferred();
    const row = await subscriber("bad@example.com");
    expect(row.next_sync_at).not.toBeNull();
    expect(row).toMatchObject({ status: "unsubscribed", sync_attempts: 1, last_sync_error: "invalid_request" });
  });

  it("a subscribe beehiiv rejected reads as off in Settings, and turning it on again is a real change that's sent again", async () => {
    const member = await subscribeAs("refused@example.com");
    api.newsletter!.next.push({ ok: false, kind: "rejected", code: "invalid_request" });
    await api.runDeferred();
    const stopped = await subscriber("refused@example.com");
    expect(stopped).toMatchObject({ status: "subscribed", next_sync_at: null, last_sync_error: "invalid_request" });
    expect((await api.call(getMyNewsletter, { token: member.token })).body).toEqual({ subscribed: false });

    // Not skipped as 'unchanged': a new version, a consent row, and a sync that reaches beehiiv.
    api.newsletter!.calls.length = 0;
    const again = await api.call(putMyNewsletter, {
      token: member.token,
      method: "PUT",
      body: { subscribed: true, consentVersion: SETTINGS.version },
    });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ subscribed: true });
    const row = await subscriber("refused@example.com");
    expect(row.version).toBe(stopped.version + 1);
    expect(row.last_sync_error).toBeNull();
    expect((await consents("refused@example.com")).filter((c) => c.action === "subscribe")).toHaveLength(2);
    await api.runDeferred();
    expect(api.newsletter!.calls).toEqual([expect.objectContaining({ op: "subscribe", email: "refused@example.com" })]);
    expect((await api.call(getMyNewsletter, { token: member.token })).body).toEqual({ subscribed: true });

    // A row that's only retrying (not stopped) still counts as subscribed, and a subscribe of it is unchanged.
    const retrying = await subscribeAs("retry@example.com");
    api.newsletter!.next.push({ ok: false, kind: "retry", code: "unexpected_status" });
    await api.runDeferred();
    expect((await api.call(getMyNewsletter, { token: retrying.token })).body).toEqual({ subscribed: true });
  });

  it("logs a configuration error on 401/403, naming the variables and never an address", async () => {
    await subscribeAs("auth@example.com");
    api.deferred.length = 0;
    api.newsletter!.answer = { ok: false, kind: "config", code: "provider_auth" };
    expect((await cron()).body).toMatchObject({ claimed: 1, retrying: 1 });
    const lines = logged();
    expect(lines.some((line) => line.includes("401/403") && line.includes("BEEHIIV_API_KEY"))).toBe(true);
    expect(lines.join("\n")).not.toContain("auth@example.com");
    expect(await subscriber("auth@example.com")).toMatchObject({ last_sync_error: "provider_auth", sync_attempts: 1 });
  });

  it("an action while a call is in flight leaves the row due: the newer state is sent next", async () => {
    const member = await subscribeAs("flip@example.com");
    api.deferred.length = 0;
    const [claimed] = await api.db.query<{ id: string; version: number; lease_token: string }>(
      `select id, version, lease_token from private.claim_newsletter_syncs(10)`,
    );
    expect(claimed.version).toBe(1);
    // Leased: another claim doesn't get it.
    expect(await api.db.query(`select * from private.claim_newsletter_syncs(10)`)).toEqual([]);
    // The person unsubscribes meanwhile.
    await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: false } });
    api.deferred.length = 0;
    const [{ result }] = await api.db.query<{ result: string }>(
      `select private.finish_newsletter_sync($1, $2, 1, 'synced') as result`,
      [claimed.id, claimed.lease_token],
    );
    expect(result).toBe("synced");
    expect(await subscriber("flip@example.com")).toMatchObject({ version: 2, synced_version: 1, lease_token: null });
    expect((await subscriber("flip@example.com")).next_sync_at).not.toBeNull();

    expect((await cron()).body).toMatchObject({ claimed: 1, synced: 1 });
    expect(api.newsletter!.calls).toEqual([{ op: "unsubscribe", email: "flip@example.com" }]);
    expect(await subscriber("flip@example.com")).toMatchObject({ version: 2, synced_version: 2, next_sync_at: null });
  });

  it("an older call's retry or rejection doesn't delay or stop a newer action", async () => {
    const member = await subscribeAs("race@example.com");
    api.deferred.length = 0;
    const [claimed] = await api.db.query<{ id: string; lease_token: string }>(`select id, lease_token from private.claim_newsletter_syncs(1)`);
    await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: false } });
    const [{ result }] = await api.db.query<{ result: string }>(
      `select private.finish_newsletter_sync($1, $2, 1, 'rejected', 'invalid_request') as result`,
      [claimed.id, claimed.lease_token],
    );
    expect(result).toBe("superseded");
    const row = await subscriber("race@example.com");
    expect(row).toMatchObject({ sync_attempts: 0, last_sync_error: null, lease_token: null });
    expect(new Date(row.next_sync_at!).getTime()).toBeLessThanOrEqual(Date.now() + 1000);
  });

  it("only the lease holder records an outcome; a lapsed lease is taken again", async () => {
    await subscribeAs("lease@example.com");
    api.deferred.length = 0;
    const [first] = await api.db.query<{ id: string; lease_token: string }>(`select id, lease_token from private.claim_newsletter_syncs(1)`);
    await api.db.query(`update private.newsletter_subscribers set lease_expires_at = now() - interval '1 second'`);
    const [second] = await api.db.query<{ id: string; lease_token: string }>(`select id, lease_token from private.claim_newsletter_syncs(1)`);
    expect(second.id).toBe(first.id);
    expect(second.lease_token).not.toBe(first.lease_token);
    const [{ result }] = await api.db.query<{ result: string }>(
      `select private.finish_newsletter_sync($1, $2, 1, 'synced') as result`,
      [first.id, first.lease_token],
    );
    expect(result).toBe("lost");
    expect((await subscriber("lease@example.com")).synced_version).toBe(0);
  });

  it("a single-row sync touches that row only", async () => {
    await subscribeAs("one@example.com");
    await subscribeAs("two@example.com");
    api.deferred.length = 0;
    const two = await subscriber("two@example.com");
    const summary = await runNewsletterSync(api.deps, { subscriberId: two.id });
    expect(summary).toMatchObject({ claimed: 1, synced: 1 });
    expect(api.newsletter!.calls.map((c) => c.email)).toEqual(["two@example.com"]);
  });

  it("logs an error, counts only, for an unsubscribe not at beehiiv 48 hours after it was asked for", async () => {
    const [sub] = await api.db.query<{ id: string }>(
      `insert into private.newsletter_subscribers (email, status, source, version, synced_version, provider_contacted, next_sync_at)
       values ('slow@example.com', 'unsubscribed', 'settings', 2, 1, true, now() + interval '1 hour') returning id`,
    );
    await api.db.query(
      `insert into private.newsletter_consents (subscriber_id, action, source, consent_version, consent_text, consented_at, confirmed_at, created_at)
       values ($1, 'subscribe', 'settings', $2, $3, now() - interval '5 days', now() - interval '5 days', now() - interval '5 days'),
              ($1, 'unsubscribe', 'settings', null, null, now() - interval '49 hours', null, now() - interval '49 hours')`,
      [sub.id, SETTINGS.version, SETTINGS.text],
    );
    const res = await cron();
    expect(res.body).toMatchObject({ claimed: 0, overdueUnsubscribes: 1 });
    const lines = logged();
    expect(lines.some((line) => line.includes("1 unsubscribe(s) not at beehiiv 48 hours"))).toBe(true);
    expect(lines.join("\n")).not.toContain("slow@example.com");
    // A recent one isn't overdue.
    await api.db.query(`update private.newsletter_subscribers set version = 3 where id = $1`, [sub.id]);
    await api.db.query(
      `insert into private.newsletter_consents (subscriber_id, action, source, consented_at) values ($1, 'unsubscribe', 'support', now())`,
      [sub.id],
    );
    expect((await cron()).body.overdueUnsubscribes).toBe(0);
  });

  it("never logs an address, through sends, failures and retries", async () => {
    api.sendEmail.mockRejectedValueOnce(new Error("550 no such user secret@example.com"));
    await footer("secret@example.com");
    await api.runDeferred();
    await confirm(await footerToken("secret@example.com"));
    api.newsletter!.next.push({ ok: false, kind: "retry", code: "network" }, { ok: false, kind: "config", code: "provider_auth" });
    await api.runDeferred();
    await makeDue("secret@example.com");
    await cron();
    expect(logged().join("\n")).not.toContain("secret@");
  });
});

describe("retention and the database's own rules", () => {
  it("purges unconfirmed links once they expire, confirmed ones 7 days after, and unsubscribed, synced subscribers 2 years after they left", async () => {
    await footerToken("old-link@example.com");
    await footerToken("new-link@example.com");
    await footerToken("expired-unused@example.com");
    await confirm(await footerToken("used-recent@example.com"));
    await api.db.query(
      `update private.newsletter_confirmations set created_at = now() - interval '11 days', expires_at = now() - interval '8 days',
              used_at = now() - interval '10 days'
        where email = 'old-link@example.com'`,
    );
    await api.db.query(
      `update private.newsletter_confirmations set created_at = now() - interval '73 hours', expires_at = now() - interval '1 hour'
        where email in ('expired-unused@example.com', 'used-recent@example.com')`,
    );
    const insert = (email: string, status: string, synced: number, changed: string) =>
      api.db.query(
        `with s as (
           insert into private.newsletter_subscribers (email, status, source, version, synced_version, status_changed_at, next_sync_at)
           values ($1, $2, 'settings', 2, $3, now() - $4::interval, null) returning id)
         insert into private.newsletter_consents (subscriber_id, action, source, consent_version, consent_text, consented_at, confirmed_at)
         select id, 'subscribe', 'settings', $5, $6, now() - interval '3 years', now() - interval '3 years' from s`,
        [email, status, synced, changed, SETTINGS.version, SETTINGS.text],
      );
    await insert("gone@example.com", "unsubscribed", 2, "25 months");
    await insert("recent@example.com", "unsubscribed", 2, "23 months");
    await insert("unsynced@example.com", "unsubscribed", 1, "25 months");
    await insert("still@example.com", "subscribed", 2, "25 months");

    expect((await cron()).status).toBe(200);
    const emails = await api.db.query<{ email: string }>(`select email from private.newsletter_subscribers order by email`);
    expect(emails.map((r) => r.email)).toEqual(["recent@example.com", "still@example.com", "unsynced@example.com", "used-recent@example.com"]);
    const [{ n }] = await api.db.query<{ n: number }>(
      `select count(*)::int as n from private.newsletter_consents c
        where not exists (select 1 from private.newsletter_subscribers s where s.id = c.subscriber_id)`,
    );
    expect(n).toBe(0);
    const links = await api.db.query<{ email: string }>(`select email from private.newsletter_confirmations order by email`);
    expect(links.map((r) => r.email)).toEqual(["new-link@example.com", "used-recent@example.com"]);
  });

  it("consent rows are append-only, except the account's own set-null when it's deleted", async () => {
    const member = await api.signUp({ email: "kept@example.com" });
    await api.call(putMyNewsletter, { token: member.token, method: "PUT", body: { subscribed: true, consentVersion: SETTINGS.version } });
    await expect(api.db.query(`update private.newsletter_consents set consent_text = 'Something else'`)).rejects.toThrow(/append-only/);
    await expect(api.db.query(`update private.newsletter_consents set confirmed_at = now() - interval '1 day'`)).rejects.toThrow(
      /append-only/,
    );
    await api.db.query(`delete from auth.users where id = $1`, [member.userId]);
    const [row] = await consents("kept@example.com");
    expect(row).toMatchObject({ user_id: null, consent_text: SETTINGS.text });
  });

  it("refuses a subscribe without its wording, a version from another source, and a non-footer link", async () => {
    await expect(
      api.db.query(`select * from private.set_newsletter_subscription('x@example.com', null, true, 'settings', null, null)`),
    ).rejects.toThrow(/newsletter_consents_subscribe_wording/);
    await expect(
      api.db.query(`select * from private.set_newsletter_subscription('x@example.com', null, true, 'settings', $1, $2)`, [
        FOOTER.version,
        FOOTER.text,
      ]),
    ).rejects.toThrow(/newsletter_consents_version_source/);
    await expect(
      api.db.query(`select private.request_newsletter_confirmation('x@example.com', $1, $2, $3, '72 hours')`, [
        "a".repeat(64),
        SETTINGS.version,
        SETTINGS.text,
      ]),
    ).rejects.toThrow(/newsletter_confirmations_consent_version_check/);
    await expect(
      api.db.query(`select * from private.set_newsletter_subscription('x@example.com', null, true, 'marketing', 'marketing-2026-12', 'x')`),
    ).rejects.toThrow(/check/);
    expect(await api.db.query(`select 1 from private.newsletter_subscribers`)).toEqual([]);
  });

  it("every registry version can be stored as consent", async () => {
    for (const [version, consent] of Object.entries(NEWSLETTER_CONSENTS)) {
      await api.db.query(`select * from private.set_newsletter_subscription($1, null, true, $2, $3, $4)`, [
        `${consent.source}@example.com`,
        consent.source,
        version,
        consent.text,
      ]);
    }
    const [{ n }] = await api.db.query<{ n: number }>(`select count(*)::int as n from private.newsletter_consents`);
    expect(n).toBe(Object.keys(NEWSLETTER_CONSENTS).length);
  });
});

// Two sessions at once: only a real server (PGlite is one connection). Run
// with TEST_DATABASE_URL (see CLAUDE.md, "Quality gates").
describe.skipIf(!process.env.TEST_DATABASE_URL)("concurrency (real Postgres only)", () => {
  const connections = () => [
    postgres(serverUrl as string, { max: 1, onnotice: () => {} }),
    postgres(serverUrl as string, { max: 1, onnotice: () => {} }),
  ];

  async function waitUntilBlocked(conn: postgres.Sql) {
    const [{ pid }] = await conn.unsafe("select pg_backend_pid() as pid");
    return async () => {
      for (let i = 0; ; i++) {
        const [row] = await api.db.query<{ wait_event_type: string | null }>(
          `select wait_event_type from pg_stat_activity where pid = $1`,
          [pid],
        );
        if (row?.wait_event_type === "Lock") return;
        if (i > 200) throw new Error("never blocked");
        await new Promise((r) => setTimeout(r, 25));
      }
    };
  }

  it("two links for one person at once at the cap: the second waits on the address's lock, then is capped", async () => {
    await footerToken("cap@example.com");
    await footerToken("cap@example.com");
    const [one, two] = connections();
    const request = (conn: postgres.Sql, n: number) =>
      // cap+n@example.com: the same person as cap@example.com (private.email_key drops the +tag).
      conn.unsafe(`select private.request_newsletter_confirmation('cap+${n}@example.com', $1, $2, $3, '72 hours') as r`, [
        String(n).repeat(64).slice(0, 64),
        FOOTER.version,
        FOOTER.text,
      ]);
    try {
      await one.unsafe("begin");
      expect((await request(one, 1))[0].r).toBe("created");
      const blocked = await waitUntilBlocked(two);
      const pending = request(two, 2).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0].r).toBe("capped");
    } finally {
      await one.end();
      await two.end();
    }
  });

  it("two first subscribes of one address at once: one row, both consents recorded", async () => {
    const [one, two] = connections();
    const call = (conn: postgres.Sql) =>
      conn.unsafe(`select result from private.set_newsletter_subscription('both@example.com', null, true, 'settings', $1, $2)`, [
        SETTINGS.version,
        SETTINGS.text,
      ]);
    try {
      await one.unsafe("begin");
      expect((await call(one))[0].result).toBe("subscribed");
      const blocked = await waitUntilBlocked(two);
      const pending = call(two).execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0].result).toBe("subscribed");
    } finally {
      await one.end();
      await two.end();
    }
    expect(await subscriber("both@example.com")).toMatchObject({ version: 2 });
    expect(await consents("both@example.com")).toHaveLength(2);
  });

  it("a signed-in subscribe while an unsubscribe holds the row: it waits, sees the unsubscribe, and subscribes (not 'unchanged')", async () => {
    await api.db.query(`select * from private.set_newsletter_subscription('flip@example.com', null, true, 'settings', $1, $2)`, [
      SETTINGS.version,
      SETTINGS.text,
    ]);
    const [one, two] = connections();
    try {
      await one.unsafe("begin");
      await one.unsafe(`select * from private.set_newsletter_subscription('flip@example.com', null, false, 'settings', null, null)`);
      const blocked = await waitUntilBlocked(two);
      const pending = two
        .unsafe(`select result from private.set_newsletter_subscription('flip@example.com', null, true, 'settings', $1, $2, now(), true)`, [
          SETTINGS.version,
          SETTINGS.text,
        ])
        .execute();
      await blocked();
      await one.unsafe("commit");
      expect((await pending)[0].result).toBe("subscribed");
    } finally {
      await one.end();
      await two.end();
    }
    expect(await subscriber("flip@example.com")).toMatchObject({ status: "subscribed", version: 3 });
  });

  it("two workers at once never claim the same row", async () => {
    for (const email of ["w1@example.com", "w2@example.com", "w3@example.com"]) {
      await api.db.query(`select * from private.set_newsletter_subscription($1, null, true, 'settings', $2, $3)`, [
        email,
        SETTINGS.version,
        SETTINGS.text,
      ]);
    }
    const [one, two] = connections();
    try {
      await one.unsafe("begin");
      const first = await one.unsafe(`select id from private.claim_newsletter_syncs(2)`);
      const second = await two.unsafe(`select id from private.claim_newsletter_syncs(2)`);
      await one.unsafe("commit");
      expect(first).toHaveLength(2);
      expect(second).toHaveLength(1);
      expect(first.map((r) => r.id)).not.toContain(second[0].id);
    } finally {
      await one.end();
      await two.end();
    }
  });
});
