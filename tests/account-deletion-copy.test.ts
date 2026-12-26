import { describe, expect, it } from "vitest";
import {
  DELETE_ACCOUNT_CONFIRM,
  DELETED_WITH_ACCOUNT,
  deletedWithAccount,
  deletedWithHostAccount,
  HOST_DELETION_DAYS,
  HOST_KEPT_ITEM,
  HOST_REPLY_DAYS,
  KEPT_AFTER_DELETION,
  keptAfterDeletion,
  ORGANISER_APPLICATION_ITEM,
  PROFILE_VS_ACCOUNT,
  RECENT_SIGN_IN_MINUTES,
  SALES_RECORDS_KEPT,
} from "@/lib/account-deletion";
import { ACCOUNT_DELETION_LOG_DAYS, ACCOUNT_INVITE_DAYS, RESOLVED_REPORT_YEARS, USERNAME_HOLD_DAYS } from "@/lib/retention";

/**
 * lib/account-deletion.ts can't import lib/retention.ts (the app shares it with no imports), so the periods its
 * lists state are written out: they must be the database's own (lib/retention.ts names the migration of each).
 */
describe("account deletion copy", () => {
  const kept = KEPT_AFTER_DELETION.join("\n");

  it("states the retention periods lib/retention.ts holds, whether the email is confirmed or not", () => {
    for (const confirmed of [true, false]) {
      const text = keptAfterDeletion(confirmed).join("\n");
      expect(text).toContain(`held for ${USERNAME_HOLD_DAYS} days`);
      expect(text).toContain(`until ${RESOLVED_REPORT_YEARS} years after`);
      expect(text).toContain(`for ${ACCOUNT_DELETION_LOG_DAYS} days`);
      expect(text).toMatch(new RegExp(`email we invited is kept for up to ${ACCOUNT_INVITE_DAYS} days`));
      // Accepted transfers have no purge: said with no period, as kept with the order.
      expect(text).toMatch(/passed on that were accepted.*names and emails with the order/);
    }
  });

  it("says what goes and what stays, and what the API needs", () => {
    expect(DELETED_WITH_ACCOUNT.length).toBeGreaterThan(0);
    expect(kept).toMatch(/tickets still work/i);
    expect(DELETE_ACCOUNT_CONFIRM).toBe("DELETE");
    expect(RECENT_SIGN_IN_MINUTES).toBe(10);
  });

  it("the constants are the confirmed-email wording", () => {
    expect(DELETED_WITH_ACCOUNT).toEqual(deletedWithAccount(true));
    expect(KEPT_AFTER_DELETION).toEqual(keptAfterDeletion(true));
  });

  // private.delete_account withdraws by the account's confirmed email only, that exact address: the copy claims no more.
  it("a confirmed email: withdrawal is claimed only for that address's orders and waitlist places, and support does the rest", () => {
    expect(kept).toContain("Orders bought with this account’s email");
    expect(kept).toMatch(/Organisers no longer see your name or email on them/);
    expect(kept).toMatch(/Orders bought with another email address .* support team can withdraw them/);
    expect(DELETED_WITH_ACCOUNT).toContain("Waitlist places joined with this account or its email.");
    // Never an unqualified promise about every order or every waitlist place.
    expect(kept).not.toMatch(/^Your orders/m);
    expect(DELETED_WITH_ACCOUNT).not.toContain("Your waitlist places.");
  });

  it("an unconfirmed email: nothing is claimed by address; confirm first or ask support", () => {
    const text = keptAfterDeletion(false).join("\n");
    expect(text).not.toMatch(/no longer see/i);
    expect(text).toMatch(/Your email isn’t confirmed, so organisers still see your name and email on orders bought with it/);
    expect(text).toMatch(/Confirm your email before deleting your account, or ask our support team to withdraw them/);
    expect(deletedWithAccount(false)).toContain("Waitlist places joined with this account.");
    expect(deletedWithAccount(false).join("\n")).not.toMatch(/its email/);
  });

  it("a host's account: no organiser application line (what happens to the host page is its own line)", () => {
    for (const confirmed of [true, false]) {
      expect(deletedWithAccount(confirmed)).toContain(ORGANISER_APPLICATION_ITEM);
      expect(deletedWithHostAccount(confirmed)).toEqual(deletedWithAccount(confirmed).filter((item) => item !== ORGANISER_APPLICATION_ITEM));
      expect(deletedWithHostAccount(confirmed)).not.toContain(ORGANISER_APPLICATION_ITEM);
    }
    // A reply is promised, never a deletion: how a host with sales is closed isn't settled.
    expect(HOST_KEPT_ITEM).toMatch(/until we’ve replied to you about closing them/);
    expect(HOST_KEPT_ITEM).toContain(SALES_RECORDS_KEPT);
    expect(HOST_KEPT_ITEM).not.toMatch(/We close them|\d+ days/);
    expect(HOST_DELETION_DAYS).toBe(HOST_REPLY_DAYS);
  });

  // A host's page (support closes the account) leaves out the organiser-application line and adds HOST_KEPT_ITEM.
  it("the host lines: the organiser-application line is in both deleted lists, once; the host's kept line is its own", () => {
    for (const confirmed of [true, false]) {
      expect(deletedWithAccount(confirmed).filter((item) => item === ORGANISER_APPLICATION_ITEM)).toHaveLength(1);
      expect(keptAfterDeletion(confirmed)).not.toContain(HOST_KEPT_ITEM);
    }
  });

  it("says deleting the profile is not deleting the account, and the other way round", () => {
    expect(PROFILE_VS_ACCOUNT.profile).toMatch(/Your account, tickets and saves stay/);
    expect(PROFILE_VS_ACCOUNT.account).toMatch(/whole Sheltüh account/);
    expect(PROFILE_VS_ACCOUNT.account).toMatch(/Tickets you’ve bought still work/);
  });
});
