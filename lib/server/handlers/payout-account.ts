import type Stripe from "stripe";
import { requireCaller } from "../auth";
import { stripeErrorLabel } from "../checkout-attempts";
import { HttpError, okPrivate, tooManyRequests, windowSeconds } from "../http";
import type { Handler } from "../route";
import { findOrganiserByOwner } from "./organiser-guard";
import type { PayoutAccount } from "@/lib/api/types";

/** Per organiser account (take_rate_limit): each read asks Stripe. */
export const PAYOUT_ACCOUNT_LIMIT = { bucket: "payout_account", hits: 30, window: "10 minutes" } as const;

/** Stripe's answer, as a bank account. */
function isBankAccount(account: Stripe.BankAccount | Stripe.Card): account is Stripe.BankAccount {
  return account.object === "bank_account";
}

/** The bank account Stripe pays Australian dollars into: AUD's default, else the first AUD one. */
export function payoutBankAccount(accounts: (Stripe.BankAccount | Stripe.Card)[]): Stripe.BankAccount | undefined {
  const aud = accounts.filter(isBankAccount).filter((a) => a.currency.toLowerCase() === "aud");
  return aud.find((a) => a.default_for_currency) ?? aud[0];
}

/**
 * GET /api/organisers/me/payout-account — the bank the caller's payouts go
 * to, as Stripe has it: `{ account: { bankName, last4 } }`, or
 * `{ account: null }` when there's nothing to show (not approved, no Stripe
 * account, payouts not enabled, no AUD bank account, or Stripe couldn't be
 * asked: the page then just leaves the bank out). Read from Stripe each
 * time; never stored, never logged (a failure logs Stripe's error type and
 * code only). Changing it stays on Stripe's onboarding link. 401; 404
 * without an organiser application; 429 past 30 in 10 minutes per account.
 * `private, no-store`.
 */
export const getPayoutAccount: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await findOrganiserByOwner(deps.db, caller.userId);
  if (!organiser) throw new HttpError(404, "No organiser application found.");
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [caller.userId, PAYOUT_ACCOUNT_LIMIT.bucket, PAYOUT_ACCOUNT_LIMIT.hits, PAYOUT_ACCOUNT_LIMIT.window],
  );
  if (!allowed) {
    throw tooManyRequests("Too many requests. Wait a moment, then try again.", windowSeconds(PAYOUT_ACCOUNT_LIMIT.window), undefined, {
      code: "rate_limited",
    });
  }
  const none: PayoutAccount = { account: null };
  if (organiser.status !== "approved" || !organiser.stripeAccountId || !organiser.payoutsEnabled) return okPrivate(none);

  let accounts: (Stripe.BankAccount | Stripe.Card)[];
  try {
    const list = await deps.stripe().accounts.listExternalAccounts(organiser.stripeAccountId, { object: "bank_account", limit: 10 });
    accounts = list.data;
  } catch (err) {
    if (!(err instanceof Error && "type" in err && typeof err.type === "string" && err.type.startsWith("Stripe"))) throw err;
    console.warn("Stripe payout account lookup failed:", stripeErrorLabel(err));
    return okPrivate(none);
  }
  const bank = payoutBankAccount(accounts);
  const body: PayoutAccount = bank ? { account: { bankName: bank.bank_name ?? null, last4: bank.last4 } } : none;
  return okPrivate(body);
};
