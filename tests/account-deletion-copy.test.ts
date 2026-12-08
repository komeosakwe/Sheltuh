import { describe, expect, it } from "vitest";
import { DELETE_ACCOUNT_CONFIRM, DELETED_WITH_ACCOUNT, KEPT_AFTER_DELETION, RECENT_SIGN_IN_MINUTES } from "@/lib/account-deletion";
import { ACCOUNT_DELETION_LOG_DAYS, RESOLVED_REPORT_YEARS, USERNAME_HOLD_DAYS } from "@/lib/retention";

/**
 * lib/account-deletion.ts can't import lib/retention.ts (the app shares it with no imports), so the periods its
 * lists state are written out: they must be the database's own (lib/retention.ts names the migration of each).
 */
describe("account deletion copy", () => {
  const kept = KEPT_AFTER_DELETION.join("\n");

  it("states the retention periods lib/retention.ts holds", () => {
    expect(kept).toContain(`held for ${USERNAME_HOLD_DAYS} days`);
    expect(kept).toContain(`until ${RESOLVED_REPORT_YEARS} years after`);
    expect(kept).toContain(`for ${ACCOUNT_DELETION_LOG_DAYS} days`);
  });

  it("says what goes and what stays, and what the API needs", () => {
    expect(DELETED_WITH_ACCOUNT.length).toBeGreaterThan(0);
    expect(kept).toMatch(/tickets still work/i);
    expect(kept).toMatch(/Organisers no longer see your name or email/);
    expect(DELETE_ACCOUNT_CONFIRM).toBe("DELETE");
    expect(RECENT_SIGN_IN_MINUTES).toBe(10);
  });
});
