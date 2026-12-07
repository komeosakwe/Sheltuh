import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "@/lib/server/email";
import {
  adminListEmailTemplates,
  adminPreviewEmailTemplate,
  adminSendEmailTemplate,
  MANUAL_EMAIL_LIMIT,
  MANUAL_EMAIL_UNAVAILABLE,
} from "@/lib/server/handlers/admin-email-templates";
import { SITE_URL, TestApi } from "./helpers/api";
import { signUpAdmin } from "./helpers/fixtures";
import { createTestDb } from "./helpers/test-db";

// Emails an admin sends by hand: lib/server/admin-email-templates.ts,
// lib/server/handlers/admin-email-templates.ts.

let api: TestApi;
let reset: () => Promise<void>;
let admin: { token: string; userId: string };

beforeAll(async () => {
  const testDb = await createTestDb();
  reset = testDb.reset;
  api = new TestApi(testDb.db);
});

beforeEach(async () => {
  await reset();
  api = new TestApi(api.db);
  admin = await signUpAdmin(api);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const meeting = (overrides: Record<string, unknown> = {}) => ({
  templateId: "organiser-meeting",
  to: "sam@example.com",
  fields: { firstName: "Sam", eventName: "Static Collective", teamMemberName: "Alex" },
  ...overrides,
});

/** As the admin unless `as` says otherwise (`null`: signed out). */
const preview = (body: unknown, as: string | null = admin.token) =>
  api.call(adminPreviewEmailTemplate, { token: as ?? undefined, body });
const send = (body: unknown, as: string | null = admin.token) => api.call(adminSendEmailTemplate, { token: as ?? undefined, body });

describe("admin only", () => {
  it("refuses members (403) and the signed out (401) on every endpoint, and sends nothing", async () => {
    const member = await api.signUp();
    for (const token of [member.token, null]) {
      const expected = token ? 403 : 401;
      expect((await api.call(adminListEmailTemplates, { token: token ?? undefined })).status).toBe(expected);
      expect((await preview(meeting(), token)).status).toBe(expected);
      expect((await send(meeting(), token)).status).toBe(expected);
    }
    expect(api.sendEmail).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/email-templates", () => {
  it("lists the three templates and their fields, without builders", async () => {
    const res = await api.call(adminListEmailTemplates, { token: admin.token });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body.items.map((t: { id: string }) => t.id)).toEqual([
      "organiser-meeting",
      "organiser-next-steps",
      "organiser-beyond-tickets",
    ]);
    const [b1, a3] = res.body.items;
    expect(b1.fields).toEqual([
      { name: "firstName", label: "Their first name", required: true, maxLength: 80 },
      { name: "eventName", label: "Event or organisation", required: true, maxLength: 80 },
      { name: "teamMemberName", label: "Your name", required: true, maxLength: 80 },
    ]);
    expect(a3.fields).toEqual([{ name: "firstName", label: "Their first name", required: false, maxLength: 80 }]);
    expect(b1).not.toHaveProperty("build");
  });
});

describe("POST /api/admin/email-templates/preview", () => {
  it("builds the email with the names in, sending nothing", async () => {
    const res = await preview(meeting());
    expect(res.status).toBe(200);
    expect(res.body.subject).toBe("Great to meet you, Sam: next steps for Static Collective");
    for (const part of [res.body.html, res.body.text]) {
      expect(part).toContain("Sam");
      expect(part).toContain("Static Collective");
      expect(part).toContain("Alex, Sheltüh");
    }
    expect(res.body.text).toContain(`${SITE_URL}/organisers/apply`);
    // The wordmark is inlined, so the preview shows it without the mail's attachments.
    expect(res.body.html).not.toContain("cid:");
    expect(res.body.html).toContain("data:image/png;base64,");
    expect(api.sendEmail).not.toHaveBeenCalled();
  });

  it("works before the address is typed, but checks one that is given", async () => {
    expect((await preview(meeting({ to: "" }))).status).toBe(200);
    const bad = await preview(meeting({ to: "not an address" }));
    expect(bad.status).toBe(400);
    expect(bad.body.fieldErrors).toEqual({ to: "Enter a valid email address." });
  });

  it("escapes what's typed", async () => {
    const res = await preview(meeting({ fields: { firstName: "<b>Sam</b>", eventName: "A & B", teamMemberName: "Alex" } }));
    expect(res.status).toBe(200);
    expect(res.body.html).not.toContain("<b>Sam</b>");
    expect(res.body.html).toContain("&#60;b&#62;Sam&#60;/b&#62;");
  });

  it("takes an optional first name on A3 and A4", async () => {
    const a3 = await preview({ templateId: "organiser-next-steps", to: "", fields: {} });
    expect(a3.status).toBe(200);
    expect(a3.body.subject).toBe("Before you publish: a few things to know");
    expect(a3.body.text).toContain("Hey there,");
    const a4 = await preview({ templateId: "organiser-beyond-tickets", to: "", fields: { firstName: " Mia " } });
    expect(a4.status).toBe(200);
    expect(a4.body.text).toContain("Hi Mia,");
  });
});

describe("validation (preview and send alike)", () => {
  it.each([
    ["an unknown template", { templateId: "ticket-email" }, { templateId: "Choose an email to send." }],
    ["no template", { templateId: undefined }, { templateId: "Choose an email to send." }],
    [
      "missing required fields",
      { fields: { firstName: "  ", eventName: "" } },
      {
        "fields.firstName": "This field is required.",
        "fields.eventName": "This field is required.",
        "fields.teamMemberName": "This field is required.",
      },
    ],
    [
      "a field over 80 characters",
      { fields: { firstName: "S".repeat(81), eventName: "E", teamMemberName: "A" } },
      { "fields.firstName": "Must be 80 characters or fewer." },
    ],
    [
      "a line break (header injection)",
      { fields: { firstName: "Sam\r\nBcc: x@example.com", eventName: "E", teamMemberName: "A" } },
      { "fields.firstName": "Remove line breaks and special characters." },
    ],
    [
      "a bidi override",
      { fields: { firstName: "Sam‮", eventName: "E", teamMemberName: "A" } },
      { "fields.firstName": "Remove line breaks and special characters." },
    ],
    [
      "a field that isn't text",
      { fields: { firstName: 42, eventName: "E", teamMemberName: "A" } },
      { "fields.firstName": "Enter text." },
    ],
    ["fields that aren't an object", { fields: ["Sam"] }, { fields: "Fill in the email's details." }],
    ["two recipients", { to: "a@example.com, b@example.com" }, { to: "Enter a valid email address." }],
    ["a display name", { to: "Sam <sam@example.com>" }, { to: "Enter a valid email address." }],
  ])("refuses %s (400)", async (_name, overrides, fieldErrors) => {
    for (const call of [preview, send]) {
      const res = await call(meeting(overrides));
      expect(res.status).toBe(400);
      expect(res.body.fieldErrors).toEqual(fieldErrors);
    }
    expect(api.sendEmail).not.toHaveBeenCalled();
  });

  it("requires the address to send", async () => {
    const res = await send(meeting({ to: "" }));
    expect(res.status).toBe(400);
    expect(res.body.fieldErrors).toEqual({ to: "This field is required." });
    expect(api.sendEmail).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/email-templates/send", () => {
  it("sends once, to the address, with the server's subject and body (never the client's)", async () => {
    const res = await send(
      meeting({ to: " sam@example.com ", subject: "Injected", html: "<script>x</script>", text: "Injected" }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.body).toEqual({
      sent: true,
      to: "sam@example.com",
      subject: "Great to meet you, Sam: next steps for Static Collective",
    });
    expect(api.sendEmail).toHaveBeenCalledTimes(1);
    const message = api.sendEmail.mock.calls[0][0] as EmailMessage;
    expect(message.to).toBe("sam@example.com");
    expect(message.subject).toBe("Great to meet you, Sam: next steps for Static Collective");
    expect(message.html).not.toContain("<script>");
    expect(message.text).not.toContain("Injected");
    expect(message.inlineImages?.length).toBe(1);
  });

  it("is a 503 when the email can't be sent (no SMTP), logging neither the address nor the content", async () => {
    api.sendEmail.mockRejectedValueOnce(new Error("SMTP refused sam@example.com"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const infos = vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await send(meeting());
    expect(res.status).toBe(503);
    expect(res.body.error).toBe(MANUAL_EMAIL_UNAVAILABLE);
    const logged = JSON.stringify([...errors.mock.calls, ...infos.mock.calls]);
    expect(logged).not.toContain("sam@example.com");
    expect(logged).not.toContain("Static Collective");
  });

  it("logs the template and the admin on a send, never the address", async () => {
    const infos = vi.spyOn(console, "info").mockImplementation(() => {});
    await send(meeting());
    expect(infos).toHaveBeenCalledWith(`Admin email sent: template organiser-meeting by admin ${admin.userId}.`);
    expect(JSON.stringify(infos.mock.calls)).not.toContain("sam@example.com");
  });

  it(`allows ${MANUAL_EMAIL_LIMIT.hits} sends an hour per admin, then 429 with Retry-After`, async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    for (let i = 0; i < MANUAL_EMAIL_LIMIT.hits; i++) expect((await send(meeting())).status).toBe(200);
    const res = await send(meeting());
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("3600");
    expect(api.sendEmail).toHaveBeenCalledTimes(MANUAL_EMAIL_LIMIT.hits);
    // Another admin has their own allowance.
    const other = await signUpAdmin(api);
    expect((await send(meeting(), other.token)).status).toBe(200);
  });
});
