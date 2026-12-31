import type { CustomerOrder } from "@/lib/api/types";

/**
 * Whether the order shows it was bought with another email than this account's, by what its page already has: the full
 * address (the browser that paid), the masked one ("m***@example.com"), or the API saying this account isn't its
 * buyer's. False when there's nothing to tell by, so a page never says "wrong account" on a guess.
 */
export function boughtWithAnotherEmail(order: Pick<CustomerOrder, "email" | "maskedEmail" | "transfers">, accountEmail: string | undefined): boolean {
  const account = accountEmail?.trim().toLowerCase();
  if (!account) return false;
  if (order.email) return order.email.trim().toLowerCase() !== account;
  if (order.transfers?.reason === "sign_in") return true;
  const [start, end, ...rest] = (order.maskedEmail ?? "").toLowerCase().split("***");
  if (!start || !end || rest.length > 0) return false;
  return !(account.startsWith(start) && account.slice(account.lastIndexOf("@")) === end);
}
