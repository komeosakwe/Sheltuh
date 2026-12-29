import Stripe from "stripe";
import { expect, vi } from "vitest";
import { AuthUnavailableError, localTokenCheck, type Caller, type VerifyAccessToken } from "@/lib/server/auth";
import type { LocalTokenResult } from "@/lib/server/local-token";
import { AuthAdminError, type AuthAdmin } from "@/lib/server/auth-admin";
import { ClipStorageError, type ClipStorage } from "@/lib/server/clip-storage";
import type { Db } from "@/lib/server/db";
import type { Deps } from "@/lib/server/deps";
import { PRO_PRICE_CENTS } from "@/lib/plans";
import type { EmailMessage } from "@/lib/server/email";
import type { MailDomainAnswer } from "@/lib/server/mail-domain";
import { PlacesUnavailableError, type GooglePlace, type PlaceSuggestion, type Places } from "@/lib/server/places";
import type { SalesClaude } from "@/lib/server/sales-claude";
import type { SalesMail } from "@/lib/server/sales-mail";
import type { AppleWalletConfig, GoogleWalletConfig } from "@/lib/server/wallet/config";
import { runHandler, type Handler } from "@/lib/server/route";

export const WEBHOOK_SECRET = "whsec_test_secret";
export const CRON_SECRET = "cron-test-secret";
export const SITE_URL = "https://sheltuh.test";
/** The publishable key a TestApi is configured with (the same mode as the fake secret key below). */
export const PUBLISHABLE_KEY = "pk_test_not_a_real_key";
/**
 * The client IP every call() sends unless its own headers say otherwise, as the
 * hosting always sets one (lib/server/client-key.ts clientIp). A test sends
 * `"x-forwarded-for": ""` (NO_CLIENT_IP) for a request without one.
 */
export const DEFAULT_CLIENT_IP = "192.0.2.200";
/** call() headers for a request without a client IP header. */
export const NO_CLIENT_IP = { "x-forwarded-for": "" } as const;

/** What Stripe returns for an embedded session (ui_mode embedded_page): an id and a client secret, no URL. */
export function embeddedSession(id: string, extra: Record<string, unknown> = {}) {
  return { id, object: "checkout.session", ui_mode: "embedded_page", url: null, client_secret: `${id}_secret_test`, ...extra };
}

/**
 * The payment options every paid Checkout Session must carry (checkout-attempts.ts
 * SESSION_PAYMENT_OPTIONS): Adaptive Pricing pinned off, so buyers pay exactly
 * the A$ total; no payment method list or wallet options, so the Dashboard's
 * cards, Apple Pay, Google Pay and Link apply; and nothing saved for later.
 */
export function expectSessionPaymentOptions(params: Record<string, unknown>) {
  expect(params.adaptive_pricing).toStrictEqual({ enabled: false });
  for (const key of [
    "payment_method_types",
    "excluded_payment_method_types",
    "payment_method_configuration",
    "payment_method_options",
    "wallet_options",
    "customer",
    "customer_creation",
    "saved_payment_method_options",
  ]) {
    expect(params, key).not.toHaveProperty(key);
  }
  expect(params.payment_intent_data, "payment_intent_data.setup_future_usage").not.toHaveProperty("setup_future_usage");
}

/**
 * What the native app's payment intent must (and must never) carry
 * (checkout-attempts.ts paymentIntentParams): A$ only, cards only (Apple Pay
 * and Google Pay are card wallets; never the Dashboard's automatic methods,
 * which admit delayed ones), nothing saved, no customer, no Stripe receipt,
 * and no method configuration or options of ours.
 */
export function expectIntentPaymentOptions(params: Record<string, unknown>) {
  expect(params.currency).toBe("aud");
  expect(params.payment_method_types).toStrictEqual(["card"]);
  for (const key of [
    "automatic_payment_methods",
    "excluded_payment_method_types",
    "payment_method_configuration",
    "payment_method_options",
    "payment_method",
    "customer",
    "setup_future_usage",
    "receipt_email",
    "confirm",
    "off_session",
    "capture_method",
    "on_behalf_of",
    "statement_descriptor",
  ]) {
    expect(params, key).not.toHaveProperty(key);
  }
}

export const OPS_ALERT_EMAIL = "ops@sheltuh.test";

/** Stripe's own offline signing/verification, for realistic webhook tests. */
const realStripe = new Stripe("sk_test_not_a_real_key");

/** A Stripe transfer as the fake makes and lists it (lib/server/order-transfers.ts). */
export interface FakeTransfer {
  id: string;
  object: "transfer";
  amount: number;
  currency: string;
  destination: string;
  source_transaction: string | null;
  transfer_group: string | null;
  metadata: Record<string, string>;
  reversed: boolean;
  amount_reversed: number;
}

/**
 * What a payment intent (with its latest charge expanded) looks like to the payouts job: a succeeded, whole,
 * undisputed A$ platform charge unless a test says otherwise (`charge` overrides the charge's fields, the
 * other overrides the payment intent's).
 */
export function fakePaymentIntent(
  id: string,
  options: { orderId?: string; amount: number; status?: string; metadata?: Record<string, string>; charge?: Record<string, unknown> },
) {
  return {
    id,
    object: "payment_intent",
    status: options.status ?? "succeeded",
    metadata: options.metadata ?? (options.orderId ? { orderId: options.orderId } : {}),
    latest_charge: {
      id: `ch_${id}`,
      object: "charge",
      status: "succeeded",
      paid: true,
      amount: options.amount,
      amount_refunded: 0,
      refunded: false,
      disputed: false,
      currency: "aud",
      transfer_data: null,
      on_behalf_of: null,
      ...options.charge,
    },
  };
}

/**
 * A payment intent in the fake: as fakePaymentIntent makes it, plus what one made by the native app's checkout
 * (paymentIntents.create) carries.
 */
export type FakeIntent = ReturnType<typeof fakePaymentIntent> & {
  customer?: string | null;
  amount?: number;
  amount_received?: number;
  currency?: string;
  client_secret?: string | null;
  payment_method_types?: string[];
  application_fee_amount?: number | null;
  transfer_data?: { destination: string } | null;
  transfer_group?: string | null;
};

/** Stripe's answer to an idempotency key reused with different parameters (HTTP 400, type idempotency_error). */
function idempotencyKeyReused(key: string) {
  return new Stripe.errors.StripeIdempotencyError({
    message: `Keys for idempotent requests can only be used with the same parameters they were first used with. (${key})`,
    type: "idempotency_error",
    statusCode: 400,
  });
}

/** Stripe's refusal to cancel a payment intent that has succeeded, is processing or is already cancelled. */
function cannotCancel(status: string) {
  return new Stripe.errors.StripeInvalidRequestError({
    message: `You cannot cancel this PaymentIntent because it has a status of ${status}.`,
    type: "invalid_request_error",
    code: "payment_intent_unexpected_state",
    statusCode: 400,
  });
}

function noSuchIntent(id: string) {
  return new Stripe.errors.StripeInvalidRequestError({
    message: `No such payment_intent: '${id}'`,
    type: "invalid_request_error",
    code: "resource_missing",
    statusCode: 404,
  });
}

/** A host's Pro subscription as Stripe has it: what the app reads of one. */
export interface FakeSubscription {
  id: string;
  object: "subscription";
  customer: string;
  status: string;
  created: number;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  ended_at: number | null;
  metadata: Record<string, string>;
  items: { data: { current_period_end: number }[] };
}

export function createFakeStripe() {
  // Payment intents the payouts job can read (set with payments.set) or the app's checkout made (paymentIntents.create),
  // and the transfers Stripe has made.
  const intents = new Map<string, FakeIntent>();
  // Each idempotency key's payment intent, and the parameters it was first sent with (Stripe compares them).
  const intentsByKey = new Map<string, { id: string; params: string }>();
  let intentsMade = 0;
  const madeTransfers: FakeTransfer[] = [];
  const byIdempotencyKey = new Map<string, FakeTransfer>();
  // Hosts' Pro subscriptions: a customer per idempotency key, and the subscriptions a test puts on them.
  const customers = new Map<string, { id: string; deleted?: true; params?: unknown }>();
  const customersByKey = new Map<string, string>();
  const subscriptions: FakeSubscription[] = [];
  // What Stripe answers about a customer that isn't there; one that was deleted can still be retrieved, as `deleted`.
  const noSuchCustomer = () =>
    new Stripe.errors.StripeInvalidRequestError({ message: "No such customer", type: "invalid_request_error", code: "resource_missing", statusCode: 404 });
  return {
    /** Every subscription Stripe has, on any customer: a test changes them, then sends an event. */
    planSubscriptions: subscriptions,
    planCustomers: customers,
    customers: {
      create: vi.fn(async (params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
        const key = options?.idempotencyKey ?? crypto.randomUUID();
        const id = customersByKey.get(key) ?? `cus_test_${customers.size + 1}`;
        customersByKey.set(key, id);
        if (!customers.has(id)) customers.set(id, { id, params });
        return { id, object: "customer" };
      }),
      retrieve: vi.fn(async (...args: [id: string, params?: unknown, options?: unknown]) => {
        const customer = customers.get(args[0]);
        if (!customer) throw noSuchCustomer();
        return { ...customer, object: "customer" };
      }),
    },
    subscriptions: {
      // Stripe's list: the customer's, newest first; `status: "all"` includes the cancelled ones.
      list: vi.fn(async (params: { customer: string; status?: string }, ...options: unknown[]) => {
        void options;
        if (customers.get(params.customer)?.deleted) throw noSuchCustomer();
        return {
          object: "list",
          has_more: false,
          data: subscriptions
            .filter((s) => s.customer === params.customer && (params.status === "all" || s.status !== "canceled"))
            .sort((a, b) => b.created - a.created)
            .map((s) => structuredClone(s)),
        };
      }),
    },
    prices: {
      retrieve: vi.fn(async (...args: [id: string, params?: unknown, options?: unknown]) => ({
        id: args[0],
        object: "price",
        active: true,
        currency: "aud",
        unit_amount: PRO_PRICE_CENTS as number,
        tax_behavior: "unspecified",
        recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
      })),
    },
    billingPortal: {
      sessions: {
        create: vi.fn(async (params: { customer: string; return_url: string }, ...options: unknown[]) => {
          void options;
          if (customers.get(params.customer)?.deleted) throw noSuchCustomer();
          return { id: "bps_test_1", object: "billing_portal.session", url: `https://billing.stripe.test/${params.customer}` };
        }),
      },
    },
    payments: {
      intents,
      set(paymentIntentId: string, options: Parameters<typeof fakePaymentIntent>[1]) {
        const intent = fakePaymentIntent(paymentIntentId, options);
        intents.set(paymentIntentId, intent);
        return intent;
      },
    },
    /** The transfers Stripe has made, oldest first. */
    madeTransfers,
    paymentIntents: {
      // (id, params?, options?): Stripe's signature, so a test can check the request options it was called with.
      retrieve: vi.fn(async (...args: [id: string, params?: unknown, options?: unknown]) => {
        const [id] = args;
        const intent = intents.get(id);
        if (!intent) throw noSuchIntent(id);
        return JSON.parse(JSON.stringify(intent)) as typeof intent;
      }),
      /**
       * The native app's checkout: one payment intent per idempotency key (a key's later calls with the same
       * parameters get the first one's; with different ones, Stripe's 400 idempotency_error), awaiting a payment
       * method, with a client secret. It carries the destination charge's application fee and transfer_data (on
       * its charge too, as Stripe's charge for it would), or a transfer order's transfer group. `payments.intents`
       * holds it; a test moves its status on.
       */
      create: vi.fn(async (params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
        const key = options?.idempotencyKey;
        const sent = JSON.stringify(params);
        const existing = key ? intentsByKey.get(key) : undefined;
        if (key && existing) {
          if (existing.params !== sent) throw idempotencyKeyReused(key);
          return JSON.parse(JSON.stringify(intents.get(existing.id))) as FakeIntent;
        }
        const id = `pi_test_app_${++intentsMade}`;
        const transferData = (params.transfer_data as { destination: string } | undefined) ?? null;
        const applicationFee = (params.application_fee_amount as number | undefined) ?? null;
        const intent: FakeIntent = {
          ...fakePaymentIntent(id, {
            amount: params.amount as number,
            status: "requires_payment_method",
            metadata: (params.metadata as Record<string, string> | undefined) ?? {},
            charge: {
              transfer_data: transferData ? { amount: null, destination: transferData.destination } : null,
              application_fee_amount: applicationFee,
              transfer_group: (params.transfer_group as string | undefined) ?? null,
            },
          }),
          amount: params.amount as number,
          amount_received: 0,
          currency: params.currency as string,
          client_secret: `${id}_secret_test`,
          payment_method_types: (params.payment_method_types as string[] | undefined) ?? [],
          application_fee_amount: applicationFee,
          transfer_data: transferData,
          transfer_group: (params.transfer_group as string | undefined) ?? null,
        };
        intents.set(id, intent);
        if (key) intentsByKey.set(key, { id, params: sent });
        return JSON.parse(JSON.stringify(intent)) as FakeIntent;
      }),
      /** Stripe's rules: only a payment intent that can still be paid can be cancelled. */
      cancel: vi.fn(async (...args: [id: string, params?: unknown, options?: unknown]) => {
        const [id] = args;
        const intent = intents.get(id);
        if (!intent) throw noSuchIntent(id);
        if (intent.status === "succeeded" || intent.status === "processing" || intent.status === "canceled") {
          throw cannotCancel(intent.status);
        }
        intent.status = "canceled";
        return JSON.parse(JSON.stringify(intent)) as FakeIntent;
      }),
    },
    transfers: {
      // Stripe's idempotency: the same key gets the transfer the first call made.
      create: vi.fn(async (params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
        const key = options?.idempotencyKey;
        const replay = key ? byIdempotencyKey.get(key) : undefined;
        if (replay) return replay;
        const transfer: FakeTransfer = {
          id: `tr_test_${madeTransfers.length + 1}`,
          object: "transfer",
          amount: params.amount as number,
          currency: params.currency as string,
          destination: params.destination as string,
          source_transaction: (params.source_transaction as string | undefined) ?? null,
          transfer_group: (params.transfer_group as string | undefined) ?? null,
          metadata: (params.metadata as Record<string, string> | undefined) ?? {},
          reversed: false,
          amount_reversed: 0,
        };
        madeTransfers.push(transfer);
        if (key) byIdempotencyKey.set(key, transfer);
        return transfer;
      }),
      list: vi.fn(async (params: { transfer_group?: string; destination?: string; limit?: number } = {}) => ({
        object: "list",
        has_more: false,
        data: madeTransfers
          .filter((t) => (params.transfer_group === undefined || t.transfer_group === params.transfer_group) &&
            (params.destination === undefined || t.destination === params.destination))
          .slice(-(params.limit ?? 10))
          .reverse(),
      })),
      createReversal: vi.fn(async (id: string, params: { amount?: number } = {}) => {
        const transfer = madeTransfers.find((t) => t.id === id);
        if (!transfer) throw new Stripe.errors.StripeInvalidRequestError({ message: "No such transfer", type: "invalid_request_error", code: "resource_missing", statusCode: 404 });
        transfer.amount_reversed += params.amount ?? transfer.amount - transfer.amount_reversed;
        transfer.reversed = transfer.amount_reversed >= transfer.amount;
        return { id: `trr_test_${transfer.id}`, object: "transfer_reversal", amount: params.amount ?? transfer.amount, transfer: id };
      }),
    },

    accounts: {
      create: vi.fn().mockResolvedValue({ id: "acct_test_1" }),
      retrieve: vi.fn().mockResolvedValue({ id: "acct_test_1", charges_enabled: true, payouts_enabled: true }),
      // One Australian bank account, the default for AUD.
      listExternalAccounts: vi.fn().mockResolvedValue({
        object: "list",
        has_more: false,
        data: [{ id: "ba_test_1", object: "bank_account", bank_name: "WESTPAC BANKING CORPORATION", last4: "6789", currency: "aud", default_for_currency: true }],
      }),
    },
    accountLinks: { create: vi.fn().mockResolvedValue({ url: "https://connect.stripe.test/onboard" }) },
    checkout: {
      sessions: {
        // None open, unless a test says so.
        list: vi.fn().mockResolvedValue({ object: "list", has_more: false, data: [] }),
        create: vi.fn().mockResolvedValue(embeddedSession("cs_test_1")),
        expire: vi.fn().mockResolvedValue({ id: "cs_test_1", status: "expired" }),
        // An open embedded session, an hour from expiring.
        retrieve: vi.fn().mockResolvedValue(
          embeddedSession("cs_test_1", {
            status: "open",
            payment_status: "unpaid",
            expires_at: Math.floor(Date.now() / 1000) + 3600,
          }),
        ),
      },
    },
    refunds: {
      create: vi.fn().mockResolvedValue({ id: "re_test_1", status: "succeeded" }),
      // Asked before a refund is reported as not completed. By default Stripe "can't be reached", so the
      // reported status stands; a test that needs Stripe's current answer mocks it.
      retrieve: vi.fn().mockRejectedValue(new Stripe.errors.StripeConnectionError({ message: "not mocked" })),
    },
    webhooks: realStripe.webhooks,
  };
}

export type FakeStripe = ReturnType<typeof createFakeStripe>;

/** A signed webhook request exactly as Stripe would send it. */
export function stripeWebhookRequest(
  event: { type: string; data: { object: unknown }; id?: string; created?: number; account?: string },
  secret = WEBHOOK_SECRET,
) {
  const payload = JSON.stringify({ id: "evt_test", object: "event", ...event });
  const signature = realStripe.webhooks.generateTestHeaderString({ payload, secret });
  return new Request(`${SITE_URL}/api/stripe/webhook`, {
    method: "POST",
    headers: { "stripe-signature": signature, "content-type": "application/json" },
    body: payload,
  });
}

/**
 * What a paid Checkout Session for this order says it charged, as Stripe sends
 * it (`amount_total`, `currency`): the order's stored total in AUD, which is
 * all the webhook fulfils (lib/server/handlers/orders.ts,
 * moneyMismatch). Nothing for an order that doesn't exist.
 */
export async function sessionAmount(db: Db, orderId: string): Promise<{ amount_total?: number; currency?: string }> {
  const [row] = await db.query<{ total_cents: number }>(`select total_cents from public.orders where id = $1`, [orderId]);
  return row ? { amount_total: Number(row.total_cents), currency: "aud" } : {};
}

/** The fake Storage's origin: its URLs are never fetched. */
export const FAKE_STORAGE_ORIGIN = "https://project.supabase.test";

/**
 * An in-memory stand-in for Supabase Storage's `event-clips` bucket
 * (lib/server/clip-storage.ts). `put` is what the browser's upload to a
 * signed URL would do. `calls` records every call by name; set `failing` to
 * make a call throw as an unreachable Storage would.
 */
export class FakeClipStorage implements ClipStorage {
  readonly objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
  readonly calls: { op: string; paths: string[] }[] = [];
  /** Operations that throw a ClipStorageError (Storage down). */
  readonly failing = new Set<string>();

  /** The browser's PUT to an upload URL. */
  put(path: string, bytes: Uint8Array, contentType = "video/mp4"): void {
    this.objects.set(path, { bytes: bytes.slice(), contentType });
  }

  /** How many times `op` was called. */
  count(op: string): number {
    return this.calls.filter((c) => c.op === op).length;
  }

  private record(op: string, paths: string[]) {
    this.calls.push({ op, paths });
    if (this.failing.has(op)) throw new ClipStorageError(op, 500);
  }

  async createUploadUrl(path: string) {
    this.record("createUploadUrl", [path]);
    return { url: `${FAKE_STORAGE_ORIGIN}/storage/v1/object/upload/sign/event-clips/${path}?token=upload-token` };
  }

  async info(path: string) {
    this.record("info", [path]);
    const object = this.objects.get(path);
    return object ? { size: object.bytes.length } : null;
  }

  async download(path: string, maxBytes: number) {
    this.record("download", [path]);
    const object = this.objects.get(path);
    if (!object) return "missing" as const;
    if (object.bytes.length > maxBytes) return "too_large" as const;
    return object.bytes.slice();
  }

  async upload(path: string, bytes: Uint8Array, contentType: string) {
    this.record("upload", [path]);
    this.objects.set(path, { bytes: bytes.slice(), contentType });
  }

  async createSignedUrl(path: string, expiresInSeconds: number) {
    this.record("createSignedUrl", [path]);
    return `${FAKE_STORAGE_ORIGIN}/storage/v1/object/sign/event-clips/${path}?token=signed-${expiresInSeconds}`;
  }

  async remove(paths: string[]) {
    this.record("remove", paths);
    for (const path of paths) this.objects.delete(path);
  }
}

/**
 * A stand-in for Supabase Auth's admin API (lib/server/auth-admin.ts), on the
 * test database's auth.users and auth.identities, as Supabase Auth behaves
 * (docs/architecture.md, "Account invites"): `generateInviteLink` answers
 * "exists" for an address with a confirmed account (or one in `existing`,
 * lower-cased), reuses an unconfirmed account as it is, or creates an
 * unconfirmed one without a password (with an 'email' identity), sets the
 * account's invited_at, and answers a fresh token hash with that account's
 * id. Calls run one at a time, as Supabase Auth looks up and creates an
 * address's account in one transaction (one account per address), and a new
 * account appears with its invited_at and identity already set.
 * `deleteUser` deletes the account and its identities (resolving if it's
 * already gone). Each
 * throws an AuthAdminError while `failing` / `failingDelete` is set.
 * `beforeGenerate` runs just before an invite link is made (e.g. someone
 * registering the address at that moment). `calls` records the addresses
 * asked for and `deleted` the accounts deleted.
 */
export class FakeAuthAdmin implements AuthAdmin {
  readonly calls: string[] = [];
  readonly deleted: string[] = [];
  readonly existing = new Set<string>();
  failing = false;
  failingDelete = false;
  beforeGenerate: ((email: string) => Promise<void>) | undefined;

  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly db: Db) {}

  generateInviteLink(email: string) {
    const run = this.queue.then(() => this.generate(email));
    this.queue = run.catch(() => {});
    return run;
  }

  private async generate(email: string) {
    this.calls.push(email);
    if (this.failing) throw new AuthAdminError("generate_link", 500);
    await this.beforeGenerate?.(email);
    if (this.existing.has(email.toLowerCase())) return "exists" as const;
    const accounts = await this.db.query<{ id: string; confirmed: boolean }>(
      `select id, email_confirmed_at is not null as confirmed from auth.users where lower(email) = lower($1) order by id`,
      [email],
    );
    if (accounts.some((a) => a.confirmed)) return "exists" as const;
    let userId = accounts[0]?.id;
    if (userId) {
      await this.db.query(`update auth.users set invited_at = now() where id = $1`, [userId]);
    } else {
      // One statement, as Supabase's one transaction: no other session sees the account without its invited_at or identity.
      userId = crypto.randomUUID();
      await this.db.query(
        `with created as (
           insert into auth.users (id, email, raw_app_meta_data, invited_at) values ($1, $2, '{}', now()) returning id
         )
         insert into auth.identities (user_id, provider) select id, 'email' from created`,
        [userId, email],
      );
    }
    return { tokenHash: `pkce_hash_${crypto.randomUUID().replace(/-/g, "")}`, userId };
  }

  async deleteUser(userId: string) {
    this.deleted.push(userId);
    if (this.failingDelete) throw new AuthAdminError("delete_user", 500);
    await this.db.query(`delete from auth.users where id = $1`, [userId]);
  }
}

/** A Google place id as Places API (New) issues them (27 characters, ChIJ…): The Tote's, in FakePlaces by default. */
export const TOTE_PLACE_ID = "ChIJtoteHotelCollingwood001";
/** Another known place, in Sydney (NSW). */
export const SYDNEY_PLACE_ID = "ChIJoperaHouseSydney0000001";
/** A known place in New Zealand: not in Australia. */
export const AUCKLAND_PLACE_ID = "ChIJskyTowerAuckland000001";

/**
 * A stand-in for Google Places API (New) (lib/server/places.ts): `known`
 * places by id (The Tote in Collingwood VIC, the Opera House in Sydney NSW,
 * the Sky Tower in Auckland); `suggestions` for any input. `calls` records
 * every call (the method, and the place id or session token; what was typed
 * is kept apart in `inputs`, for the tests that check it never reaches a log);
 * set `failing` to make every call throw PlacesUnavailableError, as Google
 * being down or over quota would.
 */
export class FakePlaces implements Places {
  readonly calls: { method: "autocomplete" | "details" | "verify"; placeId?: string; sessionToken?: string }[] = [];
  readonly inputs: string[] = [];
  failing = false;
  readonly known = new Map<string, GooglePlace>([
    [
      TOTE_PLACE_ID,
      {
        placeId: TOTE_PLACE_ID,
        formattedAddress: "71 Johnston St, Collingwood VIC 3066",
        streetAddress: "71 Johnston St",
        locality: "Collingwood",
        postcode: "3066",
        regionCode: "AU",
        state: "VIC",
      },
    ],
    [
      SYDNEY_PLACE_ID,
      {
        placeId: SYDNEY_PLACE_ID,
        formattedAddress: "Bennelong Point, Sydney NSW 2000",
        streetAddress: null,
        locality: "Sydney",
        postcode: "2000",
        regionCode: "AU",
        state: "NSW",
      },
    ],
    [
      AUCKLAND_PLACE_ID,
      {
        placeId: AUCKLAND_PLACE_ID,
        formattedAddress: "Victoria St W, Auckland CBD, Auckland 1010, New Zealand",
        streetAddress: "Victoria St W",
        locality: "Auckland",
        postcode: "1010",
        regionCode: "NZ",
        state: null,
      },
    ],
  ]);
  suggestions: PlaceSuggestion[] = [
    { placeId: TOTE_PLACE_ID, primaryText: "The Tote Hotel", secondaryText: "Johnston Street, Collingwood VIC, Australia" },
  ];

  /** How many times `method` was called. */
  count(method: "autocomplete" | "details" | "verify"): number {
    return this.calls.filter((c) => c.method === method).length;
  }

  async autocomplete(input: string, sessionToken: string) {
    this.calls.push({ method: "autocomplete", sessionToken });
    this.inputs.push(input);
    if (this.failing) throw new PlacesUnavailableError("http_503");
    return this.suggestions.map((s) => ({ ...s }));
  }

  async details(placeId: string, sessionToken: string) {
    this.calls.push({ method: "details", placeId, sessionToken });
    if (this.failing) throw new PlacesUnavailableError("timeout");
    const place = this.known.get(placeId);
    return place ? { ...place } : null;
  }

  async verify(placeId: string) {
    this.calls.push({ method: "verify", placeId });
    if (this.failing) throw new PlacesUnavailableError("timeout");
    const place = this.known.get(placeId);
    return place ? { ...place, formattedAddress: null } : null;
  }
}

export class TestApi {
  readonly stripe = createFakeStripe();
  /** Every email the API "sent". Make it throw to simulate an SMTP outage. */
  readonly sendEmail = vi.fn<(message: EmailMessage) => Promise<void>>().mockResolvedValue(undefined);
  /** Work handlers deferred until after the response (Deps.defer). Run with runDeferred(). */
  readonly deferred: (() => Promise<void>)[] = [];
  /** The cron secret this API is configured with; undefined to simulate CRON_SECRET being unset. */
  cronSecret: string | undefined = CRON_SECRET;
  /** The Stripe publishable key as Deps reports it; undefined to simulate it unset or of the wrong mode. */
  stripePublishableKey: string | undefined = PUBLISHABLE_KEY;
  /** STRIPE_SECRET_KEY's mode as Deps reports it (the same as PUBLISHABLE_KEY's). */
  stripeKeyMode: "test" | "live" | undefined = "test";
  /** STRIPE_CONNECT_WEBHOOK_SECRET; undefined (the default) to simulate it unset. */
  stripeConnectWebhookSecret: string | undefined;
  /** RATE_LIMIT_SECRET; undefined (the default) to simulate it unset: the limits' keys are then salted with the webhook secret. */
  rateLimitSecret: string | undefined;
  /** Whether test payments count here (false simulates Vercel's Production). */
  testPaymentsAllowed = true;
  /** DELAYED_PAYOUTS as Deps reports it: false (today's destination charges) unless a test turns it on. */
  delayedPayouts = false;
  /** TICKET_HOLDS_OFF: new checkouts hold no general admission tickets. */
  ticketHoldsOff = false;
  /** Selling Pro (PRO_BILLING, STRIPE_PRO_PRICE_ID); undefined (the default): off. */
  proBilling: { priceId: string } | undefined;
  /** Event clips' Storage; undefined to simulate SUPABASE_CLIP_STORAGE_KEY being unset. */
  clipStorage: FakeClipStorage | undefined = new FakeClipStorage();
  /** Supabase Auth's admin API for invites; undefined to simulate SUPABASE_ADMIN_INVITE_KEY being unset. */
  authAdmin: FakeAuthAdmin | undefined;
  /** ADMIN_NOTIFY_EMAILS as Deps reports it (parsed); empty to simulate it unset. */
  adminNotifyEmails: string[] = [];
  /** Where ops alerts go; undefined to simulate OPS_ALERT_EMAIL being unset. */
  opsAlertEmail: string | undefined = OPS_ALERT_EMAIL;
  /** Google Wallet passes; undefined (the default) to simulate the GOOGLE_WALLET_* variables unset. */
  googleWallet: GoogleWalletConfig | undefined;
  /** Apple Wallet passes; undefined (the default) to simulate the APPLE_WALLET_* variables unset. */
  appleWallet: AppleWalletConfig | undefined;
  /** Google Places; undefined to simulate GOOGLE_MAPS_API_KEY being unset. */
  places: FakePlaces | undefined = new FakePlaces();
  /** The sales tracker's Gmail link and Claude; undefined (the default) to simulate them switched off. */
  salesMail: SalesMail | undefined;
  salesClaude: SalesClaude | undefined;
  /** The addresses the site's own emails and support come from. */
  siteAddresses: string[] = [];
  /** The account that sends the site's emails (SMTP_USER), when it's one the tests link. */
  smtpLogin: string | undefined;
  /** EMAIL_DOMAIN_CHECKS as Deps reports it: on unless a test turns it off. */
  emailDomainChecks = true;
  /**
   * What the fake DNS says about a domain (Deps.mailDomain): `accepts` for
   * every domain not listed here, so test addresses (@example.com) pass.
   */
  readonly mailDomainAnswers = new Map<string, MailDomainAnswer>();
  /** Every domain looked up, in order. */
  readonly mailDomainLookups: string[] = [];
  /**
   * EVENT_REMINDER_FROM_HOUR as Deps reports it. 0 (from local midnight) unless a test sets it, so a test's cron run
   * queues the reminders its events are due whatever the time of day it runs at; production's default is 8
   * (DEFAULT_EVENT_REMINDER_FROM_HOUR).
   */
  eventReminderFromHour = 0;
  /** How many times a handler marked the public event pages stale (Deps.revalidateEventPages). */
  eventPageRevalidations = 0;
  /** Supabase Auth can't be reached: no token can be checked. */
  authDown = false;
  /**
   * How tokens were checked: `network` counts each ask of (fake) Supabase
   * Auth (verifyAccessToken, checkAccessToken, and verifyAccessTokenLocally's
   * fallback), `local` each check verifyAccessTokenLocally settled itself.
   */
  readonly tokenChecks = { network: 0, local: 0 };
  /**
   * What the local check makes of a token: `verify` (as with an asymmetric
   * signing key: a known token is valid, its admin role from the token) or
   * `unverifiable` (as with a shared-secret HS256 project, or the keys
   * unreachable: everything goes to Supabase Auth). Like production, a valid
   * token stays valid locally after its account is deleted.
   */
  localTokens: "verify" | "unverifiable" = "verify";
  private readonly callers = new Map<string, Caller>();
  /**
   * The account lookup behind verifyAccessToken, bound once: a test that
   * replaces or spies on `db.query` later doesn't see (or intercept) it.
   */
  private readonly accountQuery: Db["query"];

  constructor(readonly db: Db) {
    this.authAdmin = new FakeAuthAdmin(db);
    this.accountQuery = db.query.bind(db);
  }

  /** As production's getUser: a token of an account that's been deleted is refused. */
  private async callerOf(token: string): Promise<Caller | null> {
    const caller = this.callers.get(token);
    if (!caller) return null;
    const found = await this.accountQuery(`select 1 from auth.users where id = $1`, [caller.userId]);
    return found.length > 0 ? caller : null;
  }

  /** The fake local check (lib/server/local-token.ts's answers, for the test tokens). */
  private async localResult(token: string): Promise<LocalTokenResult> {
    if (this.localTokens === "unverifiable") return { kind: "unverifiable" };
    const caller = this.callers.get(token);
    if (!caller) return { kind: "invalid" };
    const adminRole = caller.isAdmin || caller.mfaRequired === true;
    // An admin's token goes on to Supabase Auth (counted there).
    if (!adminRole) this.tokenChecks.local += 1;
    return { kind: "valid", claims: { sub: caller.userId, adminRole } };
  }

  get deps(): Deps {
    const verifyAccessToken: VerifyAccessToken = async (token) => {
      this.tokenChecks.network += 1;
      return this.authDown ? null : this.callerOf(token);
    };
    return {
      db: this.db,
      verifyAccessToken,
      checkAccessToken: async (token) => {
        this.tokenChecks.network += 1;
        if (this.authDown) throw new AuthUnavailableError();
        return this.callerOf(token);
      },
      verifyAccessTokenLocally: localTokenCheck((token) => this.localResult(token), verifyAccessToken),
      stripe: () => this.stripe as unknown as Stripe,
      stripeWebhookSecret: () => WEBHOOK_SECRET,
      rateLimitSecret: () => this.rateLimitSecret,
      stripeConnectWebhookSecret: () => this.stripeConnectWebhookSecret,
      stripePublishableKey: () => this.stripePublishableKey,
      stripeKeyMode: () => this.stripeKeyMode,
      testPaymentsAllowed: () => this.testPaymentsAllowed,
      siteUrl: () => SITE_URL,
      sendEmail: this.sendEmail,
      defer: (task) => {
        this.deferred.push(task);
      },
      cronSecret: () => this.cronSecret,
      delayedPayouts: () => this.delayedPayouts,
      ticketHoldsOff: () => this.ticketHoldsOff,
      proBilling: () => this.proBilling,
      clipStorage: () => this.clipStorage,
      authAdmin: () => this.authAdmin,
      adminNotifyEmails: () => this.adminNotifyEmails,
      opsAlertEmail: () => this.opsAlertEmail,
      googleWallet: () => this.googleWallet,
      appleWallet: async () => this.appleWallet,
      places: () => this.places,
      salesMail: () => this.salesMail,
      salesClaude: () => this.salesClaude,
      siteAddresses: () => this.siteAddresses,
      smtpLogin: () => this.smtpLogin,
      emailDomainChecks: () => this.emailDomainChecks,
      mailDomain: async (domain) => {
        this.mailDomainLookups.push(domain);
        return this.mailDomainAnswers.get(domain) ?? "accepts";
      },
      eventReminderFromHour: () => this.eventReminderFromHour,
      revalidateEventPages: () => {
        this.eventPageRevalidations += 1;
      },
    };
  }

  /** Runs everything deferred so far (and anything that defers in turn), as Next's after() would once the response is sent. */
  async runDeferred(): Promise<void> {
    while (this.deferred.length > 0) await this.deferred.shift()!();
  }

  /**
   * Creates an auth user and returns a bearer token for them. Their email
   * counts as verified unless `emailVerified: false`. They count as already
   * welcomed (a record of each onboarding email, no job) unless `welcomed:
   * false`, so the cron runs and organiser applications of tests that aren't
   * about onboarding emails don't send them any (the triggers and the cron's
   * queueing are live in every test database); onboarding-emails.test.ts opts out.
   */
  async signUp(
    options: { admin?: boolean; email?: string; emailVerified?: boolean; welcomed?: boolean } = {},
  ): Promise<{ token: string; userId: string; email: string }> {
    const userId = crypto.randomUUID();
    const email = options.email ?? `${userId.slice(0, 8)}@example.com`;
    // app_metadata as Supabase stores it: the database reads the admin role too (ticket_check_ins_guard),
    // and email_confirmed_at (private.notify_followers).
    await this.db.query(
      `insert into auth.users (id, email, raw_app_meta_data, email_confirmed_at)
       values ($1, $2, $3::text::jsonb, case when $4 then now() end)`,
      [userId, email, JSON.stringify(options.admin ? { role: "admin" } : {}), options.emailVerified ?? true],
    );
    if (options.welcomed ?? true) {
      await this.db.query(
        `insert into private.onboarding_emails (user_id, kind)
         select $1, k from unnest(array['member_welcome', 'organiser_welcome', 'organiser_next_steps']) as k`,
        [userId],
      );
    }
    const token = `token-${userId}`;
    this.callers.set(token, {
      userId,
      email,
      emailVerified: options.emailVerified ?? true,
      isAdmin: Boolean(options.admin),
      // Just signed in (the token's amr time): a fresh session, as after a real sign-in.
      authenticatedAt: Math.floor(Date.now() / 1000),
    });
    return { token, userId, email };
  }

  /** Another bearer token for an existing user, e.g. to act as them once their email is no longer verified. */
  tokenFor(caller: Caller): string {
    const token = `token-${crypto.randomUUID()}`;
    this.callers.set(token, caller);
    return token;
  }

  async call<P extends Record<string, string>>(
    handler: Handler<P>,
    options: {
      params?: P;
      token?: string;
      body?: unknown;
      query?: Record<string, string>;
      method?: string;
      /** Extra request headers, e.g. `x-forwarded-for` (DEFAULT_CLIENT_IP by default; NO_CLIENT_IP for none). */
      headers?: Record<string, string>;
    } = {},
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests assert on arbitrary response JSON
  ): Promise<{ status: number; body: any; headers: Headers }> {
    const url = new URL(`${SITE_URL}/api/test`);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
    const req = new Request(url, {
      method: options.method ?? (options.body === undefined ? "GET" : "POST"),
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": DEFAULT_CLIENT_IP,
        ...options.headers,
        ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
    return this.send(handler, req, options.params);
  }

  /** As call(), but the raw Response (a redirect, or a binary body such as a .pkpass). */
  async callRaw<P extends Record<string, string>>(
    handler: Handler<P>,
    options: { params?: P; query?: Record<string, string>; headers?: Record<string, string> } = {},
  ): Promise<Response> {
    const url = new URL(`${SITE_URL}/api/test`);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
    return runHandler(handler, new Request(url, { headers: options.headers }), (options.params ?? {}) as P, this.deps);
  }

  /** A request, or one still being built (a webhook fixture that reads the order's amount first). */
  async send<P extends Record<string, string>>(handler: Handler<P>, req: Request | Promise<Request>, params?: P) {
    const res = await runHandler(handler, await req, (params ?? {}) as P, this.deps);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers };
  }
}
