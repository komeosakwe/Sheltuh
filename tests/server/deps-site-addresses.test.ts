import { afterEach, expect, it, vi } from "vitest";
import { SUPPORT_EMAIL } from "@/lib/contact";

/** Which mailboxes the sales tracker won't read (docs/architecture/sales-tracker.md, "Sales tracker: Gmail"). */

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("are where the site's emails and support come from, not the account that sends them: that can be a person's own", async () => {
  vi.stubEnv("DATABASE_URL", "postgres://nobody:none@127.0.0.1:1/none");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:1");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "placeholder");
  vi.stubEnv("SMTP_USER", " Sam@sheltuh.test");
  vi.stubEnv("EMAIL_FROM", "Sheltüh <Tickets@sheltuh.test>");
  const { getDeps } = await import("@/lib/server/deps");
  expect(getDeps().siteAddresses()).toEqual(["tickets@sheltuh.test", SUPPORT_EMAIL]);
  expect(getDeps().smtpLogin()).toBe("sam@sheltuh.test");
});
