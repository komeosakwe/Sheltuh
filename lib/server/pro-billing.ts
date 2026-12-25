import { createHash } from "node:crypto";
import type Stripe from "stripe";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import { SESSION_PAYMENT_OPTIONS, STRIPE_SESSION_REQUEST, stripeErrorLabel } from "./checkout-attempts";
import type { Deps } from "./deps";
import { copyOfSubscription, getHostPlan, hostPlansMissing, isLiveStatus, planLivemode, type SubscriptionCopy } from "./host-plan";
import { HttpError } from "./http";
import { raiseOpsNotice } from "./ops-notice";
import type { OrganiserRecord } from "./types";

/**
 * Pro's billing in Stripe (docs/architecture.md, "Pro plan"): a subscription
 * on the platform's own account, never a host's connected one, bought on
 * Stripe's Checkout page and managed on its customer portal. What's kept here
 * is a copy of the host's subscription, always read from Stripe
 * (syncHostPlan): an event only says that it's time to look.
 */

/** In the metadata of everything made for Pro, so it's recognisable in Stripe and never taken for an order. */
export const HOST_PLAN_PURPOSE = "host_plan";

/** Where Stripe sends the host back to. */
const PRO_PAGE = "/dashboard/pro";

/** How long a checkout page stays open (Stripe takes 30 minutes to 24 hours). */
const CHECKOUT_MINUTES = 60;
/** How many closed pages in one minute a request looks past for one that's open. */
const CLOSED_PAGE_TRIES = 5;
/** A checkout page is offered again only with at least this long left. */
const REUSE_MIN_SECONDS = 5 * 60;

export function billingUnavailable(status: 502 | 503): HttpError {
  return new HttpError(status, "Billing isn't available right now. Try again later.", undefined, { code: "billing_unavailable" });
}

const isStripeError = (err: unknown) => err instanceof Error && "type" in err && typeof err.type === "string" && err.type.startsWith("Stripe");
const isMissingInStripe = (err: unknown) => isStripeError(err) && "code" in (err as object) && (err as { code?: unknown }).code === "resource_missing";

/** Runs a call to Stripe: 502 `billing_unavailable` when Stripe refuses or can't be reached, logged by its error type and code only. */
async function askStripe<T>(what: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    if (!isStripeError(err)) throw err;
    console.error(`Pro billing: Stripe couldn't ${what} (${stripeErrorLabel(err)}).`);
    throw billingUnavailable(502);
  }
}

/** The order in which a customer's subscriptions decide their plan, best first; the newest of equals. */
const RANK = ["active", "trialing", "past_due", "unpaid", "paused", "incomplete"];
const rank = (status: string) => (RANK.includes(status) ? RANK.indexOf(status) : RANK.length);

function decidingSubscription(subscriptions: Stripe.Subscription[]): Stripe.Subscription | undefined {
  return [...subscriptions].sort((a, b) => rank(a.status) - rank(b.status) || b.created - a.created)[0];
}

async function subscriptionsOf(deps: Deps, customer: string): Promise<Stripe.Subscription[]> {
  try {
    return (await deps.stripe().subscriptions.list({ customer, status: "all", limit: 100 }, STRIPE_SESSION_REQUEST)).data;
  } catch (err) {
    if (isMissingInStripe(err)) return [];
    throw err;
  }
}

/**
 * Copies the customer's subscription from Stripe as it is now, and returns
 * it (null: none). Safe to repeat and in any order: each read takes the row's
 * next number before asking Stripe, and is saved only if no later one was. A
 * change sends an event after it, whose own read is then later than every
 * read that missed it. A customer deleted in Stripe has none (deleting one
 * ends its subscriptions). Throws any other error of Stripe's as is.
 * Undefined when no host has that customer.
 */
export async function syncHostPlan(deps: Deps, customerId: string): Promise<SubscriptionCopy | null | undefined> {
  const livemode = planLivemode(deps);
  const [turn] = await deps.db.query<{ organiser_id: string; n: string | number }>(
    `update private.host_plans set sync_started = sync_started + 1
      where stripe_customer_id = $1 and livemode = $2
      returning organiser_id, sync_started as n`,
    [customerId, livemode],
  );
  if (!turn) return undefined;

  const data = await subscriptionsOf(deps, customerId);
  const deciding = decidingSubscription(data);
  const copy = deciding ? copyOfSubscription(deciding) : null;
  await deps.db.query(
    `update private.host_plans h
        set stripe_subscription_id = $3::text, status = $4::text, current_period_end = $5::text::timestamptz, ends_at = $6::text::timestamptz,
            past_due_since = case
              when $4::text is distinct from 'past_due' then null
              when h.stripe_subscription_id = $3::text then coalesce(h.past_due_since, now())
              else now() end,
            sync_applied = $2::bigint, updated_at = now()
      where h.stripe_customer_id = $1 and h.sync_applied < $2::bigint`,
    [customerId, turn.n, copy?.subscriptionId ?? null, copy?.status ?? null, copy?.currentPeriodEnd ?? null, copy?.endsAt ?? null],
  );

  if (data.filter((s) => isLiveStatus(s.status)).length > 1) {
    await raiseOpsNotice(deps, `pro-twice:${turn.organiser_id}`.slice(0, 50), "1 day", {
      title: "A host has two Pro subscriptions",
      lead: "One host has more than one Pro subscription running, so they may be paying twice.",
      facts: [`Organiser id: ${turn.organiser_id}`],
      todo: ["In Stripe (Customers), open the customer with this organiser id, cancel the extra subscription and refund what it charged."],
      raisedAt: new Date(),
    });
  }
  return copy;
}

const SUBSCRIPTION_EVENTS: ReadonlySet<string> = new Set([
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
]);

export const isSubscriptionEvent = (type: string) => SUBSCRIPTION_EVENTS.has(type);

/**
 * `customer.subscription.created` / `.updated` / `.deleted`: the host's copy
 * is read again. Whatever the event itself says is ignored, so an old or
 * repeated one can't undo a newer state. Handled whether or not billing is
 * on: turning it off stops new subscriptions, not the ones already running. A
 * customer that's no host's is left alone. A failure to read Stripe is
 * thrown, so the webhook answers 500 and the event comes again.
 */
export async function handleSubscriptionEvent(deps: Deps, event: Stripe.Event): Promise<void> {
  const subscription = event.data.object as Stripe.Subscription;
  const customerId = typeof subscription.customer === "string" ? subscription.customer : subscription.customer?.id;
  if (!customerId) return;
  try {
    const copy = await syncHostPlan(deps, customerId);
    if (copy === undefined && subscription.metadata?.purpose === HOST_PLAN_PURPOSE) {
      console.error(`Stripe ${event.id}: a Pro subscription whose customer no host has; look for it in Stripe.`);
    }
  } catch (err) {
    if (await hostPlansMissing(deps.db, err)) return;
    throw err;
  }
}

/** Whether a payment was a host's for Pro: its customer in Stripe is one of our hosts'. Asks Stripe only once any host has one. */
export async function isHostPlanPayment(deps: Deps, paymentIntentId: string): Promise<boolean> {
  try {
    const [any] = await deps.db.query(`select 1 from private.host_plans limit 1`);
    if (!any) return false;
    const { customer } = await deps.stripe().paymentIntents.retrieve(paymentIntentId, {}, STRIPE_SESSION_REQUEST);
    const customerId = typeof customer === "string" ? customer : customer?.id;
    if (!customerId) return false;
    const [host] = await deps.db.query(`select 1 from private.host_plans where stripe_customer_id = $1`, [customerId]);
    return host !== undefined;
  } catch (err) {
    if (!(await hostPlansMissing(deps.db, err))) {
      console.warn(`Pro billing: whose payment it was couldn't be checked (${stripeErrorLabel(err)}).`);
    }
    return false;
  }
}

/**
 * The host's customer in Stripe, made the first time. Recorded before any
 * checkout is offered, so a subscription's events always find their host. Two
 * requests at once get the same one (the idempotency key). One that has been
 * deleted in Stripe is replaced.
 */
async function ensureCustomer(deps: Deps, organiser: OrganiserRecord, recorded: string | null): Promise<string> {
  if (recorded) {
    const gone = await askStripe("read a host's customer", async () => {
      try {
        return Boolean((await deps.stripe().customers.retrieve(recorded, {}, STRIPE_SESSION_REQUEST)).deleted);
      } catch (err) {
        if (isMissingInStripe(err)) return true;
        throw err;
      }
    });
    if (!gone) return recorded;
  }
  const livemode = planLivemode(deps);
  const customer = {
    name: organiser.displayName,
    email: organiser.contactEmail,
    metadata: { purpose: HOST_PLAN_PURPOSE, organiserId: organiser.organiserId },
  };
  // Stripe refuses a key used again with other details, so a host who has changed theirs since gets another key.
  const details = createHash("sha256").update(JSON.stringify([customer.name, customer.email])).digest("hex").slice(0, 16);
  const made = await askStripe("make a host's customer", () =>
    deps.stripe().customers.create(customer, {
      idempotencyKey: `pro-customer-${livemode ? "live" : "test"}-${organiser.organiserId}-${recorded ?? "first"}-${details}`,
      ...STRIPE_SESSION_REQUEST,
    }),
  );
  try {
    // Only over the one it replaces: another request may have been first.
    const [row] = await deps.db.query<{ customer_id: string }>(
      `insert into private.host_plans as h (organiser_id, livemode, stripe_customer_id) values ($1, $2, $3)
       on conflict (organiser_id, livemode) do update
         set stripe_customer_id = case when h.stripe_customer_id = $4 then excluded.stripe_customer_id else h.stripe_customer_id end
       returning h.stripe_customer_id as customer_id`,
      [organiser.organiserId, livemode, made.id, recorded],
    );
    return row.customer_id;
  } catch (err) {
    if (await hostPlansMissing(deps.db, err)) throw billingUnavailable(503);
    throw err;
  }
}

/** Refuses to sell Pro at any price but the one shown: A$, PRO_PRICE_CENTS, every month. */
async function checkPrice(deps: Deps, priceId: string): Promise<void> {
  const price = await askStripe("read Pro's price", () => deps.stripe().prices.retrieve(priceId, {}, STRIPE_SESSION_REQUEST));
  const { recurring } = price;
  if (
    !price.active ||
    price.currency !== "aud" ||
    price.unit_amount !== PRO_PRICE_CENTS ||
    // Tax on top would charge more than the price shown.
    price.tax_behavior === "exclusive" ||
    recurring?.interval !== "month" ||
    recurring.interval_count !== 1 ||
    recurring.usage_type !== "licensed"
  ) {
    console.error("Pro billing: STRIPE_PRO_PRICE_ID isn't an active monthly A$ price of PRO_PRICE_CENTS (lib/plans.ts), so nothing is sold.");
    throw billingUnavailable(502);
  }
}

const openCheckouts = async (deps: Deps, customer: string) =>
  (await deps.stripe().checkout.sessions.list({ customer, status: "open", limit: 100 }, STRIPE_SESSION_REQUEST)).data.filter(
    (session) => session.mode === "subscription",
  );

/** Closes checkout pages. One that can't be (just paid, say) is logged and left: they close by themselves within the hour. */
async function closeCheckouts(deps: Deps, sessions: Stripe.Checkout.Session[]): Promise<void> {
  for (const { id } of sessions) {
    try {
      await deps.stripe().checkout.sessions.expire(id, {}, STRIPE_SESSION_REQUEST);
    } catch (err) {
      if (!isStripeError(err)) throw err;
      console.warn(`Pro billing: a checkout page couldn't be closed (${stripeErrorLabel(err)}).`);
    }
  }
}

/**
 * Closes the checkout pages a host has open, once they shouldn't pay any
 * more: they were given Pro free, or suspended. For Deps.defer: never throws,
 * and asks Stripe only about a host who has been to checkout.
 */
export async function closeProCheckouts(deps: Deps, organiserId: string): Promise<void> {
  try {
    const { customerId } = await getHostPlan(deps.db, organiserId, planLivemode(deps));
    if (customerId) await closeCheckouts(deps, await openCheckouts(deps, customerId));
  } catch (err) {
    console.warn(`Pro billing: a host's checkout pages couldn't be closed (${stripeErrorLabel(err)}).`);
  }
}

/**
 * The page on Stripe where the host subscribes. Never a second subscription:
 * the customer's own are read from Stripe first (409 `already_subscribed`;
 * the copy kept here isn't enough to refuse on, an event may have been lost),
 * a page still open is given again, and two requests at once get one page (the
 * idempotency key, good for the minute). Pages at another price are closed.
 */
export async function proCheckoutUrl(deps: Deps, priceId: string, organiser: OrganiserRecord, recorded: string | null): Promise<string> {
  const refuseASecond = async (customer: string) => {
    const current = await askStripe("read a host's subscription", () => syncHostPlan(deps, customer));
    if (current && isLiveStatus(current.status)) throw alreadySubscribed(current.status);
  };
  if (recorded) await refuseASecond(recorded);
  await checkPrice(deps, priceId);
  const customer = await ensureCustomer(deps, organiser, recorded);
  if (customer !== recorded) await refuseASecond(customer);

  const open = await askStripe("list a host's checkouts", () => openCheckouts(deps, customer));
  await closeCheckouts(
    deps,
    open.filter((s) => s.metadata?.priceId !== priceId),
  );
  const usable = open.find((s) => s.url && s.metadata?.priceId === priceId && s.expires_at - Date.now() / 1000 > REUSE_MIN_SECONDS);
  if (usable?.url) return usable.url;

  const metadata = { purpose: HOST_PLAN_PURPOSE, organiserId: organiser.organiserId, priceId };
  // The same for every request in the minute, as the idempotency key is: Stripe refuses a key with other details.
  const minute = Math.floor(Date.now() / 60_000);
  let idempotencyKey = `pro-checkout-${customer}-${priceId}-${minute}`;
  for (let i = 0; i < CLOSED_PAGE_TRIES; i += 1) {
    const { id } = await askStripe("make a host's checkout", () =>
      deps.stripe().checkout.sessions.create(
        {
          mode: "subscription",
          customer,
          // As checkPrice found it: never shown or charged in another currency.
          currency: "aud",
          line_items: [{ price: priceId, quantity: 1 }],
          // Cards (and the wallets that hold them): paid or not at once.
          payment_method_types: ["card"],
          success_url: `${deps.siteUrl()}${PRO_PAGE}?checkout=done`,
          cancel_url: `${deps.siteUrl()}${PRO_PAGE}?checkout=cancelled`,
          expires_at: (minute + CHECKOUT_MINUTES) * 60,
          metadata,
          subscription_data: { metadata },
          ...SESSION_PAYMENT_OPTIONS,
        },
        { idempotencyKey, ...STRIPE_SESSION_REQUEST },
      ),
    );
    // A key used before gets the first answer word for word, "open" included, even when that page has been closed since.
    const page = await askStripe("read a host's checkout", () => deps.stripe().checkout.sessions.retrieve(id, {}, STRIPE_SESSION_REQUEST));
    if (page.status === "open" && page.url) return page.url;
    if (page.status === "complete") await refuseASecond(customer);
    // The next key follows from the closed page, so two requests at once still get one page.
    idempotencyKey = `pro-checkout-${customer}-after-${id}`;
  }
  throw billingUnavailable(502);
}

/** 409: they have one going, by Stripe's word just now, paid up or not. */
function alreadySubscribed(status: string): HttpError {
  const paid = status === "active" || status === "trialing";
  return new HttpError(
    409,
    paid ? "You already have a Pro subscription." : "Your Pro subscription has a payment that didn't go through. Update your card on the billing page.",
    undefined,
    { code: "already_subscribed" },
  );
}

/**
 * Stripe's page for the host's card, invoices and cancelling. The copy is read
 * again on the way, so one that missed an event is put right; failing to
 * never keeps a host from cancelling. Null when Stripe has no such customer
 * any more: there's nothing left to manage.
 */
export async function billingPortalUrl(deps: Deps, customerId: string): Promise<string | null> {
  try {
    await syncHostPlan(deps, customerId);
  } catch (err) {
    console.warn(`Pro billing: a host's subscription couldn't be read again (${stripeErrorLabel(err)}).`);
  }
  return askStripe("open the billing page", async () => {
    try {
      const session = await deps
        .stripe()
        .billingPortal.sessions.create({ customer: customerId, return_url: `${deps.siteUrl()}${PRO_PAGE}` }, STRIPE_SESSION_REQUEST);
      return session.url;
    } catch (err) {
      if (isMissingInStripe(err)) return null;
      throw err;
    }
  });
}
