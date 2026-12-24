import { describe, expect, it } from "vitest";
import { maskEmail } from "@/lib/server/email-address";
import { boughtWithAnotherEmail } from "@/lib/order-account";

describe("boughtWithAnotherEmail", () => {
  it.each([
    ["the full address, ignoring case", { email: "Mia@Example.com" }, "mia@example.com", false],
    ["another full address", { email: "mia@example.com" }, "max@example.com", true],
    ["the full address over what the API says of the account", { email: "mia@example.com", transfers: { canSend: false, reason: "sign_in" as const } }, "mia@example.com", false],
    ["an address that masks the same", { maskedEmail: maskEmail("Mia@example.com") }, "mia@example.com", false],
    ["another first letter", { maskedEmail: maskEmail("mia@example.com") }, "sam@example.com", true],
    ["another domain", { maskedEmail: maskEmail("mia@example.com") }, "mia@work.example.com", true],
    ["masks the same, but the API says it isn't the buyer's", { maskedEmail: maskEmail("mia@example.com"), transfers: { canSend: false, reason: "sign_in" as const } }, "max@example.com", true],
    ["nothing to tell by", {}, "mia@example.com", false],
    ["a mask with no address in it", { maskedEmail: "***" }, "mia@example.com", false],
    ["no account email", { email: "mia@example.com" }, undefined, false],
  ])("%s", (_, order, account, expected) => {
    expect(boughtWithAnotherEmail(order, account)).toBe(expected);
  });
});
