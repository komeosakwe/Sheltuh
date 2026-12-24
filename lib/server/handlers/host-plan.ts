import type { AdminHostPlan, HostPlan, ProBillingLink } from "@/lib/api/types";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import { addDays, isCalendarDate, melbourneDateOf } from "../analytics-range";
import { requireAdmin, requireCaller } from "../auth";
import type { Deps } from "../deps";
import { getHostPlan, hostPlansMissing, planLivemode, type HostPlanState } from "../host-plan";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { parseMessageText } from "../message-input";
import { isUuid } from "../pagination";
import { billingPortalUrl, closeProCheckouts, proCheckoutUrl } from "../pro-billing";
import type { Handler } from "../route";
import type { OrganiserRecord } from "../types";
import { fail } from "../validation";
import { MAX_SUSPEND_REASON_LENGTH } from "./admin";
import { findOrganiserByOwner, findOrganiserById, requireApprovedOrganiser } from "./organiser-guard";

/**
 * The host's plan (docs/architecture.md, "Pro plan"): what it is, buying Pro
 * and managing it on Stripe's pages, and free access given by an admin.
 */

/** Per account, checkout and portal together: each asks Stripe several things. */
export const PRO_BILLING_LIMIT = { bucket: "pro_billing", hits: 20, window: "10 minutes" } as const;

/** The furthest ahead free access can be given. */
const MAX_FREE_ACCESS_DAYS = 731;

const ORGANISER_NOT_FOUND = "Organiser not found.";

function toHostPlan(deps: Deps, organiser: OrganiserRecord, state: HostPlanState): HostPlan {
  return {
    plan: state.access ? "pro" : "free",
    access: state.access,
    subscription: state.subscription,
    billing: {
      available: deps.proBilling() !== undefined && organiser.status === "approved" && !state.access,
      canManage: state.subscription !== null,
      priceCents: PRO_PRICE_CENTS,
    },
  };
}

/**
 * GET /api/organisers/me/plan: the caller's own plan, whatever their
 * organiser's status (a suspended host may have a subscription to cancel).
 * 401; 404 without an organiser. `private, no-store`.
 */
export const getMyPlan: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await findOrganiserByOwner(deps.db, caller.userId);
  if (!organiser) throw new HttpError(404, "No organiser application found.");
  return okPrivate(toHostPlan(deps, organiser, await getHostPlan(deps.db, organiser.organiserId, planLivemode(deps))));
};

async function takeBillingTurn(deps: Deps, userId: string): Promise<void> {
  const [{ allowed }] = await deps.db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, $2, $3, $4::interval) as allowed`,
    [userId, PRO_BILLING_LIMIT.bucket, PRO_BILLING_LIMIT.hits, PRO_BILLING_LIMIT.window],
  );
  if (allowed) return;
  throw tooManyRequests("Too many tries. Wait a few minutes, then try again.", windowSeconds(PRO_BILLING_LIMIT.window), undefined, {
    code: "rate_limited",
  });
}

async function refuseIfFree(deps: Deps, organiserId: string): Promise<HostPlanState> {
  const state = await getHostPlan(deps.db, organiserId, planLivemode(deps));
  if (!state.comp) return state;
  throw new HttpError(409, "You have Pro free right now. You can subscribe once that ends.", undefined, { code: "has_free_access" });
}

/**
 * POST /api/organisers/me/plan/checkout: 200 ProBillingLink, Stripe's page to
 * subscribe on. Nothing is decided here: Pro starts when Stripe says the
 * subscription has (handleSubscriptionEvent). 401; 404 `billing_off`; 403
 * not an approved organiser; 409 `already_subscribed`, or `has_free_access`
 * (nobody pays for what they have free); 429; 502 / 503 `billing_unavailable`.
 */
export const startProCheckout: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const billing = deps.proBilling();
  if (!billing) throw new HttpError(404, "Pro isn't on sale yet.", undefined, { code: "billing_off" });
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  const { customerId } = await refuseIfFree(deps, organiser.organiserId);
  await takeBillingTurn(deps, caller.userId);
  const url = await proCheckoutUrl(deps, billing.priceId, organiser, customerId);
  // An admin may have given Pro free, or suspended them, meanwhile: closing the open pages then came too early for this one.
  try {
    await requireApprovedOrganiser(deps.db, caller);
    await refuseIfFree(deps, organiser.organiserId);
  } catch (err) {
    await closeProCheckouts(deps, organiser.organiserId);
    throw err;
  }
  return okPrivate({ url } satisfies ProBillingLink);
};

const nothingToManage = () =>
  new HttpError(404, "You don't have a subscription to manage.", undefined, { code: "no_billing_account" });

/**
 * POST /api/organisers/me/plan/portal: 200 ProBillingLink, Stripe's page to
 * change the card, see invoices or cancel. For any host who has a customer
 * there, whatever their organiser's status and whether or not Pro is still on
 * sale: whoever is paying can always stop. 401; 404 `no_billing_account`;
 * 429; 502 `billing_unavailable`.
 */
export const openBillingPortal: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await findOrganiserByOwner(deps.db, caller.userId);
  const customerId = organiser && (await getHostPlan(deps.db, organiser.organiserId, planLivemode(deps))).customerId;
  if (!customerId) throw nothingToManage();
  await takeBillingTurn(deps, caller.userId);
  const url = await billingPortalUrl(deps, customerId);
  if (!url) throw nothingToManage();
  return okPrivate({ url } satisfies ProBillingLink);
};

// ---------------------------------------------------------------------------
// Admin: free access
// ---------------------------------------------------------------------------

async function adminHostPlan(deps: Deps, organiserId: string): Promise<AdminHostPlan> {
  const organiser = isUuid(organiserId) ? await findOrganiserById(deps.db, organiserId) : undefined;
  if (!organiser) throw new HttpError(404, ORGANISER_NOT_FOUND);
  const state = await getHostPlan(deps.db, organiserId, planLivemode(deps));
  const { comp } = state;
  return {
    ...toHostPlan(deps, organiser, state),
    freeAccess: comp && { until: comp.until, reason: comp.reason, givenAt: comp.createdAt.toISOString() },
  };
}

function parseReason(value: unknown, errors: Record<string, string>): string {
  return parseMessageText(value, "reason", errors, { allowLinks: true, label: "Reasons", maxLength: MAX_SUSPEND_REASON_LENGTH });
}

/** Runs one of the two functions: 503 `pro_unavailable` while the database lacks the migration. */
async function changeFreeAccess(deps: Deps, sql: string, params: unknown[]): Promise<string> {
  try {
    const [row] = await deps.db.query<{ result: string }>(sql, params);
    return row.result;
  } catch (err) {
    if (!(await hostPlansMissing(deps.db, err))) throw err;
    throw new HttpError(503, "Pro isn't set up in the database yet.", undefined, { code: "pro_unavailable" });
  }
}

/** GET /api/admin/organisers/[organiserId]/pro: 200 AdminHostPlan; 404 unknown. */
export const adminGetHostPlan: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  await requireAdmin(req, deps.verifyAccessToken);
  return okPrivate(await adminHostPlan(deps, organiserId));
};

/**
 * POST /api/admin/organisers/[organiserId]/pro (GiveFreeProInput): Pro for
 * free up to and including `until`, in place of any running now
 * (private.grant_host_plan_comp), logged on the organiser's log with the
 * reason. 200 AdminHostPlan (nothing logged when it's the same again); 400
 * `fieldErrors.until` / `.reason`; 404 unknown; 409 not approved; 503.
 */
export const adminGiveFreePro: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const reason = parseReason(body.reason, errors);
  const today = melbourneDateOf();
  const until = typeof body.until === "string" && isCalendarDate(body.until) ? body.until : null;
  if (until === null) errors.until = "Enter a valid date (YYYY-MM-DD).";
  else if (until < today) errors.until = "The last day can't be in the past.";
  else if (until > addDays(today, MAX_FREE_ACCESS_DAYS)) errors.until = "Choose a day within two years.";
  if (Object.keys(errors).length > 0) fail(errors);
  if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);

  const result = await changeFreeAccess(deps, `select private.grant_host_plan_comp($1, $2, $3::text::date, $4) as result`, [
    organiserId,
    admin.userId,
    until,
    reason,
  ]);
  if (result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  if (result === "not_approved") throw new HttpError(409, "Only an approved organiser can be given Pro.");
  // Nobody pays for what they now have free.
  deps.defer(() => closeProCheckouts(deps, organiserId));
  return okPrivate(await adminHostPlan(deps, organiserId));
};

/**
 * POST /api/admin/organisers/[organiserId]/pro/end {reason}: ends free access
 * now, whatever the organiser's status (private.end_host_plan_comp), logged
 * with the reason. A subscription isn't touched. 200 AdminHostPlan (nothing
 * logged when there was none); 400 `fieldErrors.reason`; 404 unknown; 503.
 */
export const adminEndFreePro: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const reason = parseReason(body.reason, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  if (!isUuid(organiserId)) throw new HttpError(404, ORGANISER_NOT_FOUND);

  const result = await changeFreeAccess(deps, `select private.end_host_plan_comp($1, $2, $3) as result`, [organiserId, admin.userId, reason]);
  if (result === "not_found") throw new HttpError(404, ORGANISER_NOT_FOUND);
  return okPrivate(await adminHostPlan(deps, organiserId));
};
