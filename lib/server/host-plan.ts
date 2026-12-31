import type Stripe from "stripe";
import { PRO_REQUIRED, type HostPlan, type HostSubscription } from "@/lib/api/types";
import { PRO_GRACE_DAYS } from "@/lib/plans";
import { PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import type { Deps } from "./deps";
import { HttpError } from "./http";
import { raiseOpsNotice } from "./ops-notice";

/**
 * Whether an organiser has Pro (docs/architecture.md, "Pro plan"): by a
 * subscription, as Stripe last had it (private.host_plans), or as free access
 * an admin gave (private.host_plan_comps). Read from the database only, so a
 * report never waits for Stripe; ./pro-billing.ts keeps the copy up to date.
 */

/** Stripe's statuses for a subscription that's still going: the host has one, so mustn't start another. */
const LIVE: ReadonlySet<string> = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);

export const isLiveStatus = (status: string) => LIVE.has(status);

export interface HostPlanState {
  access: HostPlan["access"];
  subscription: HostSubscription | null;
  /** Their customer in Stripe, on the platform's own account. */
  customerId: string | null;
  /** The copy says it renews, but the renewal was never heard of (LATE_RENEWAL_MS): the host may be paying without Pro. */
  renewalMissing: boolean;
  /** The free access running now. */
  comp: { until: string; endsAt: Date; reason: string; createdAt: Date } | null;
}

/** Which of an organiser's rows this deployment reads: a test key's subscriptions never count as live ones. */
export const planLivemode = (deps: Pick<Deps, "stripeKeyMode">): boolean => deps.stripeKeyMode() !== "test";

const DAY_MS = 24 * 60 * 60_000;
/**
 * How long a copy still counts past the day it was good to, while Stripe's
 * word on what came next (renewed, unpaid, over) is on its way: a cancelled
 * subscription's last day, and any other's renewal. Later than that the event
 * was lost; the next checkout or visit to the billing page asks Stripe again.
 */
const LATE_END_MS = DAY_MS;
const LATE_RENEWAL_MS = 3 * DAY_MS;
const iso = (at: Date | null) => at?.toISOString() ?? null;

interface PlanRow {
  customer_id: string | null;
  status: string | null;
  current_period_end: Date | string | null;
  ends_at: Date | string | null;
  past_due_since: Date | string | null;
  comp_until: string | null;
  comp_ends_at: Date | string | null;
  comp_reason: string | null;
  comp_created_at: Date | string | null;
}

/** The subscription as the API tells it. */
function subscriptionOf(row: PlanRow, now: number): HostSubscription | null {
  const date = (value: Date | string | null) => (value === null ? null : new Date(value));
  const endsAt = date(row.ends_at);
  switch (row.status) {
    case null:
      return null;
    case "active":
    case "trialing": {
      const renewsAt = date(row.current_period_end);
      const goodTo = endsAt ?? renewsAt;
      if (goodTo && goodTo.getTime() + (endsAt ? LATE_END_MS : LATE_RENEWAL_MS) <= now) {
        return { state: "ended", renewsAt: null, endsAt: iso(goodTo) };
      }
      return endsAt
        ? { state: "cancelling", renewsAt: null, endsAt: iso(endsAt) }
        : { state: "active", renewsAt: iso(renewsAt), endsAt: null };
    }
    case "past_due": {
      const grace = new Date(date(row.past_due_since)!.getTime() + PRO_GRACE_DAYS * DAY_MS);
      // One that was cancelled as well still ends when it was going to.
      return { state: "payment_failed", renewsAt: null, endsAt: iso(endsAt && endsAt < grace ? endsAt : grace) };
    }
    case "unpaid":
    case "paused":
      return { state: "payment_failed", renewsAt: null, endsAt: null };
    case "incomplete":
      return { state: "incomplete", renewsAt: null, endsAt: null };
    default:
      return { state: "ended", renewsAt: null, endsAt: iso(endsAt) };
  }
}

/** Pro from the subscription alone, or null. */
function subscriptionAccess(subscription: HostSubscription | null, now: number): HostPlan["access"] {
  switch (subscription?.state) {
    // Stripe says when it's over (its status changes), so an event that's a little late never cuts off a host who has paid.
    case "active":
    case "cancelling":
      return { source: "subscription", until: subscription.endsAt };
    case "payment_failed":
      return subscription.endsAt && Date.parse(subscription.endsAt) > now
        ? { source: "subscription", until: subscription.endsAt }
        : null;
    default:
      return null;
  }
}

const FREE: HostPlanState = { access: null, subscription: null, customerId: null, renewalMissing: false, comp: null };

/** The organiser's plan now. Everyone is on Free before the migration is applied. */
export async function getHostPlan(db: Db, organiserId: string, livemode: boolean, now = Date.now()): Promise<HostPlanState> {
  let row: PlanRow | undefined;
  try {
    [row] = await db.query<PlanRow>(
      `select h.stripe_customer_id as customer_id, h.status, h.current_period_end, h.ends_at, h.past_due_since,
              c.until::text as comp_until, c.ends_at as comp_ends_at, c.reason as comp_reason, c.created_at as comp_created_at
         from (select $1::uuid as id) o
         left join private.host_plans h on h.organiser_id = o.id and h.livemode = $2
         left join private.host_plan_comps c on c.organiser_id = o.id and c.ended_at is null and c.ends_at > now()`,
      [organiserId, livemode],
    );
  } catch (err) {
    if (await hostPlansMissing(db, err)) return FREE;
    throw err;
  }
  if (!row) return FREE;
  const subscription = subscriptionOf(row, now);
  const comp = row.comp_ends_at
    ? {
        until: row.comp_until!,
        endsAt: new Date(row.comp_ends_at),
        reason: row.comp_reason!,
        createdAt: new Date(row.comp_created_at!),
      }
    : null;
  const paid = subscriptionAccess(subscription, now);
  // The last moment of its last day, so the date shown is the one the admin gave.
  const free: HostPlan["access"] = comp
    ? { source: "complimentary", until: new Date(comp.endsAt.getTime() - 1).toISOString() }
    : null;
  // Whichever lasts longer.
  const lasts = (access: HostPlan["access"]) => (access ? (access.until ? Date.parse(access.until) : Infinity) : -Infinity);
  return {
    access: lasts(free) > lasts(paid) ? free : paid,
    subscription,
    customerId: row.customer_id,
    renewalMissing: (row.status === "active" || row.status === "trialing") && row.ends_at === null && subscription?.state === "ended",
    comp,
  };
}

/**
 * getHostPlan for the host's own request. When a renewal was never heard of
 * the admins are told, once a day at most however many hosts it's about,
 * after the response: Stripe's events may not be arriving.
 */
export async function hostPlanNow(deps: Deps, organiserId: string): Promise<HostPlanState> {
  const state = await getHostPlan(deps.db, organiserId, planLivemode(deps));
  if (state.renewalMissing) {
    deps.defer(() =>
      raiseOpsNotice(deps, "pro-renewal-missing", "1 day", {
        title: "A Pro renewal wasn't heard about",
        lead: "A host's Pro subscription was due to renew over 3 days ago and Stripe hasn't told us what happened, so they've lost Pro and may still be paying. Other hosts may be affected too.",
        facts: [`Organiser id: ${organiserId}`],
        todo: [
          "In Stripe (Developers, Webhooks), check that the customer.subscription events are switched on and being delivered.",
          "In Stripe (Customers), find the customer with this organiser id and resend their subscription's newest event: that puts their plan right.",
        ],
        raisedAt: new Date(),
      }),
    );
  }
  return state;
}

/** 402 `pro_required` unless the organiser has Pro. For a caller already known to be that organiser. */
export async function requirePro(deps: Deps, organiserId: string): Promise<void> {
  const { access } = await hostPlanNow(deps, organiserId);
  if (!access) throw new HttpError(402, "This is part of Pro.", undefined, { code: PRO_REQUIRED });
}

/** Stripe's answer in the columns it's kept in. */
export interface SubscriptionCopy {
  subscriptionId: string;
  status: string;
  currentPeriodEnd: string | null;
  endsAt: string | null;
}

const fromUnix = (seconds: number | null | undefined) =>
  typeof seconds === "number" && Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null;

export function copyOfSubscription(subscription: Stripe.Subscription): SubscriptionCopy {
  // Stripe keeps the billing period on the subscription's items; Pro has one.
  const periodEnd = fromUnix(subscription.items?.data[0]?.current_period_end);
  return {
    subscriptionId: subscription.id,
    status: subscription.status,
    currentPeriodEnd: periodEnd,
    endsAt:
      fromUnix(subscription.ended_at) ??
      fromUnix(subscription.cancel_at) ??
      (subscription.cancel_at_period_end ? periodEnd : null),
  };
}

/** Logged once per process while the database lacks the migration. */
let missingWarned = false;

/**
 * True when `err` is an undefined table or function error AND the catalogue
 * confirms 20261229000000_host_plans.sql isn't applied (as promoCodesMissing,
 * ./promo-codes.ts): the app works without it, with every host on Free.
 */
export async function hostPlansMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select to_regclass('private.host_plans') is null or to_regclass('private.host_plan_comps') is null as missing`,
    );
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!missingWarned) {
    missingWarned = true;
    console.warn("Pro plan: migration 20261229000000_host_plans.sql isn't applied; every host is on Free until it is.");
  }
  return true;
}
