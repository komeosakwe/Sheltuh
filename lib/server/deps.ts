import { createClient } from "@supabase/supabase-js";
import { revalidatePath, revalidateTag } from "next/cache";
import { after } from "next/server";
import Stripe from "stripe";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { parseAdminNotifyEmails } from "./admin-review-email";
import { createAppleSignIn, type AppleSignIn } from "./apple-sign-in";
import { tokenChecks, type VerifyAccessToken } from "./auth";
import { createAuthAdmin, type AuthAdmin } from "./auth-admin";
import { createClipStorage, type ClipStorage } from "./clip-storage";
import { createPostgresDb, type Db } from "./db";
import { createSmtpSender, type SendEmail } from "./email";
import { isPlainEmailAddress, redactForLog } from "./email-address";
import { createMailDomainLookup, type MailDomainAnswer } from "./mail-domain";
import { createObjectStorage, type ObjectStorage } from "./object-storage";
import { createPlaces, type Places } from "./places";
import { createSalesClaude, type SalesClaude } from "./sales-claude";
import { addressesIn, createSalesMail, type SalesMail } from "./sales-mail";
import { matchingPublishableKey, stripeSecretKeyMode, testPaymentsAllowed, type StripeMode } from "./stripe-keys";
import {
  appleWalletGetter,
  googleWalletConfigFromEnv,
  hasAppleWalletVariables,
  loadWalletConfig,
  type AppleWalletConfig,
  type GoogleWalletConfig,
} from "./wallet/config";

/**
 * Everything a handler needs from the outside world. Route files get the
 * real ones from getDeps(); tests pass fakes (tests/server/).
 */
export interface Deps {
  db: Db;
  /** The caller behind a token; null when it isn't valid, or couldn't be checked (./auth.ts tokenChecks). */
  verifyAccessToken: VerifyAccessToken;
  /** As verifyAccessToken, but throws AuthUnavailableError when the token couldn't be checked. */
  checkAccessToken: VerifyAccessToken;
  stripe(): Stripe;
  stripeWebhookSecret(): string;
  /**
   * RATE_LIMIT_SECRET (optional, server-only): what the anonymous rate
   * limits' client and order keys are salted with (./client-limits.ts
   * rateLimitSecretOf), on its own so it can be rotated without touching the
   * webhook. Undefined when unset: the keys are then salted with
   * STRIPE_WEBHOOK_SECRET, as before this variable existed.
   */
  rateLimitSecret(): string | undefined;
  /** The signing secret of the endpoint for connected accounts' events (hosts' payout status); undefined when there isn't one. */
  stripeConnectWebhookSecret(): string | undefined;
  /**
   * The Stripe publishable key the payment page mounts Stripe's form with,
   * or undefined when it's unset or its mode (test or live) isn't the secret
   * key's (logged, without either key). Card checkouts are refused (503)
   * before anything is written when it's undefined.
   */
  stripePublishableKey(): string | undefined;
  /** STRIPE_SECRET_KEY's mode; undefined when it can't be told. The webhook settles only events of this mode. */
  stripeKeyMode(): StripeMode | undefined;
  /** Whether Stripe test payments count here: not on Vercel's Production, unless STRIPE_ALLOW_TEST_MODE=1 (./stripe-keys.ts). */
  testPaymentsAllowed(): boolean;
  /** Public origin of this app, for Stripe redirect URLs, e.g. https://sheltuh.com.au */
  siteUrl(): string;
  /** Transactional email (ticket delivery). Throws if SMTP isn't configured. */
  sendEmail: SendEmail;
  /**
   * Runs `task` after the response has been sent (Next's `after()`), so the
   * buyer isn't kept waiting on SMTP. Best-effort: the task must be safe to
   * lose, because the cron route (/api/cron/email-outbox) picks up anything
   * it didn't finish. Must be called while handling a request.
   */
  defer(task: () => Promise<void>): void;
  /** The shared secret Vercel Cron sends as `Authorization: Bearer …`; undefined when unset (cron routes then refuse everything). */
  cronSecret(): string | undefined;
  /**
   * DELAYED_PAYOUTS=1 (server-only): new paid checkouts are charged on the
   * platform with the organiser's share transferred about 2 days after the
   * event ends ("separate charges and transfers", lib/server/order-transfers.ts),
   * instead of a destination charge that pays the organiser at once. Unset
   * (or anything but "1") is today's behaviour exactly. Read when an order is
   * made only: the order records its method, and everything after follows the
   * order, not this switch.
   */
  delayedPayouts(): boolean;
  /**
   * TICKET_HOLDS_OFF=1 (server-only): new paid checkouts hold no general
   * admission tickets, on any event; they go to whoever pays first, as before
   * holds. Holds already made run out as usual. An admin can do the same for
   * one event, for a while (adminReleaseTicketHolds, ./handlers/admin.ts).
   */
  ticketHoldsOff(): boolean;
  /**
   * Selling Pro (./pro-billing.ts): the Stripe price it's sold at, or
   * undefined while it's off (proBillingFromEnv). Off, nobody can subscribe;
   * hosts who already have can still manage and cancel.
   */
  proBilling(): { priceId: string } | undefined;
  /**
   * Event clips' Supabase Storage (lib/server/clip-storage.ts), created on
   * first use; undefined when SUPABASE_CLIP_STORAGE_KEY (or the Supabase URL)
   * is unset, and the clip routes then answer 503.
   */
  clipStorage(): ClipStorage | undefined;
  /**
   * The event album's Cloudflare R2 bucket (lib/server/object-storage.ts),
   * created on first use; undefined until R2_ACCOUNT_ID, R2_BUCKET,
   * R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are all set (and the account id
   * and bucket are well formed): the album's routes then answer 503
   * `album_storage_unavailable`, and its deletion queue waits.
   */
  albumStorage(): ObjectStorage | undefined;
  /**
   * Supabase Auth's admin API for account invites (lib/server/auth-admin.ts),
   * created on first use; undefined when SUPABASE_ADMIN_INVITE_KEY (or the
   * Supabase URL) is unset: creating and resending invites, and the invite
   * page's "Create account", then answer 503.
   */
  authAdmin(): AuthAdmin | undefined;
  /**
   * ADMIN_NOTIFY_EMAILS (optional, server-only): where the admins' "waiting
   * for your review" emails go, instead of every admin account's address
   * (lib/server/admin-review-email.ts). Empty when unset or when no entry is
   * a valid address.
   */
  adminNotifyEmails(): string[];
  /**
   * Where ops alerts (payment exceptions) are emailed: OPS_ALERT_EMAIL, one
   * plain address. Undefined when unset or invalid: alerts are then logged
   * and skipped (the exceptions are still listed for admins).
   */
  opsAlertEmail(): string | undefined;
  /**
   * "Add to Google Wallet" (lib/server/wallet/): the issuer and service
   * account, read once from GOOGLE_WALLET_ISSUER_ID,
   * GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL and GOOGLE_WALLET_PRIVATE_KEY;
   * undefined when any is unset or invalid (logged once, by variable name
   * only), and Google passes are then off: no button, and their route is a 404.
   */
  googleWallet(): GoogleWalletConfig | undefined;
  /**
   * "Add to Apple Wallet": the Pass Type ID certificate and key, read once
   * from the APPLE_WALLET_* variables and proven by signing a test manifest
   * (lib/server/wallet/apple.ts, loaded with node-forge only when one of them
   * is set); undefined when any required one is unset or invalid, or can't
   * sign (logged once), or once either certificate has expired (logged once),
   * and Apple passes are then off.
   */
  appleWallet(): Promise<AppleWalletConfig | undefined>;
  /**
   * Google Places API (New) for the venue search and the check of a saved
   * place id (lib/server/places.ts), created on first use; undefined when
   * GOOGLE_MAPS_API_KEY is unset: the places routes then answer 503
   * `places_unavailable`, and saving an event with a new Google place too
   * (organisers drop a pin instead).
   */
  places(): Places | undefined;
  /**
   * Reading the team's Gmail for the sales tracker (./sales-mail.ts);
   * undefined until SALES_GOOGLE_CLIENT_ID, SALES_GOOGLE_CLIENT_SECRET and
   * SALES_MAIL_KEY are all set.
   */
  salesMail(): SalesMail | undefined;
  /** Claude sorting those emails (./sales-claude.ts); undefined until SALES_CLAUDE_API_KEY is set. */
  salesClaude(): SalesClaude | undefined;
  /**
   * The addresses the site's own emails (EMAIL_FROM) and support come from,
   * lower case: the sales tracker never reads their mail. Not SMTP_USER: the
   * account that sends them can be a person's own, with these as aliases.
   */
  siteAddresses(): readonly string[];
  /** The account that sends the site's emails (SMTP_USER), lower case. Its Sent folder holds them too. */
  smtpLogin(): string | undefined;
  /**
   * The buyer email checks beyond the format (lib/server/email-domain.ts):
   * the typo list and the DNS lookup. On unless EMAIL_DOMAIN_CHECKS is "off"
   * (server-only; the switch for a typo-list false positive or a DNS
   * problem). Off, only the format is checked.
   */
  emailDomainChecks(): boolean;
  /**
   * Whether a domain can receive email, by DNS (lib/server/mail-domain.ts):
   * `accepts`, `no_mail`, or `unknown` (no answer in time: accepted). Never
   * throws; only the domain is looked up and nothing is logged.
   */
  mailDomain(domain: string): Promise<MailDomainAnswer>;
  /**
   * Sign in with Apple's token exchange and revocation, for account deletion
   * (lib/server/apple-sign-in.ts), created on first use; undefined when
   * APPLE_SIGN_IN_APP_CLIENT_ID or APPLE_SIGN_IN_APP_CLIENT_SECRET is unset
   * or unusable (logged once, by variable name): a deletion then skips the
   * revocation and still happens.
   */
  appleSignIn(): AppleSignIn | undefined;
  /**
   * The local hour (0 to 23, in each event's own time zone) from which an
   * event that is tomorrow gets its day-before reminder
   * (private.queue_event_reminders' p_from_hour): EVENT_REMINDER_FROM_HOUR
   * (server-only), else DEFAULT_EVENT_REMINDER_FROM_HOUR (8), so the
   * 5-minute email cron doesn't send reminders in the night. An invalid value
   * is ignored (the default, with a warning once).
   */
  eventReminderFromHour(): number;
  /**
   * Marks every public event page (/events/[slug], cached for
   * EVENT_PAGE_REVALIDATE_SECONDS) as stale, so the next visit to each
   * renders it again: called after a change to what a page's cached HTML
   * holds (whether an event is published, its title, description, venue,
   * time or photo). Must be called while handling a request (Next's
   * revalidatePath); never throws.
   */
  revalidateEventPages(): void;
}

/** EVENT_REMINDER_FROM_HOUR when it isn't set: reminders for tomorrow's events from 8 am in the event's zone. */
export const DEFAULT_EVENT_REMINDER_FROM_HOUR = 8;

/** EVENT_REMINDER_FROM_HOUR read: a whole hour from 0 to 23, else the default (`invalid` says it was set but unusable). */
export function parseEventReminderFromHour(raw: string | undefined): { hour: number; invalid: boolean } {
  const text = raw?.trim();
  if (!text) return { hour: DEFAULT_EVENT_REMINDER_FROM_HOUR, invalid: false };
  if (!/^\d{1,2}$/.test(text) || Number(text) > 23) return { hour: DEFAULT_EVENT_REMINDER_FROM_HOUR, invalid: true };
  return { hour: Number(text), invalid: false };
}

/**
 * PRO_BILLING=1 and STRIPE_PRO_PRICE_ID, both needed, where the Stripe key's
 * payments count here (a test key's don't on Vercel's Production). Anything
 * else is off.
 */
export function proBillingFromEnv(env: Readonly<Record<string, string | undefined>>): { priceId: string } | undefined {
  const priceId = env.STRIPE_PRO_PRICE_ID?.trim() ?? "";
  if (env.PRO_BILLING?.trim() !== "1" || !/^price_[A-Za-z0-9_]{1,250}$/.test(priceId)) return undefined;
  const mode = stripeSecretKeyMode(env.STRIPE_SECRET_KEY);
  if (mode === undefined || (mode === "test" && !testPaymentsAllowed(env))) return undefined;
  return { priceId };
}

/** The public event page's route, as revalidatePath takes a route pattern (every slug at once). */
export const EVENT_PAGE_ROUTE = "/events/[slug]";
/** The cache tag on the /events page's server read of its first page (lib/server/events-page.ts). */
export const EVENTS_FEED_TAG = "events-feed";
/** How long a cached event page is served before it's rendered again (app/events/[slug]/page.tsx `revalidate`). */
export const EVENT_PAGE_REVALIDATE_SECONDS = 60;

/**
 * A required environment variable, trimmed: a space or line break pasted into a dashboard
 * along with a key or secret (a Stripe webhook signing secret above all) would otherwise make
 * every signature check fail. None of these values can meaningfully start or end with whitespace.
 */
export function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

let cached: Deps | undefined;

export function getDeps(): Deps {
  if (cached) return cached;

  const db = createPostgresDb(requireEnv("DATABASE_URL"));
  const supabase = createClient(
    requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    requireEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  let stripe: Stripe | undefined;
  // null: looked, and it isn't configured.
  let clipStorage: ClipStorage | null | undefined;
  let albumStorage: ObjectStorage | null | undefined;
  let authAdmin: AuthAdmin | null | undefined;
  let adminNotifyEmails: string[] | undefined;
  let googleWallet: GoogleWalletConfig | null | undefined;
  let places: Places | null | undefined;
  let appleSignIn: AppleSignIn | null | undefined;
  let salesMail: SalesMail | null | undefined;
  let salesClaude: SalesClaude | null | undefined;
  let reminderFromHour: number | undefined;
  const smtp = createSmtpSender();
  const appleWallet = appleWalletGetter(async () =>
    hasAppleWalletVariables() ? (await import("./wallet/apple")).loadAppleWallet() : undefined,
  );

  cached = {
    db,
    ...tokenChecks(supabase.auth),
    stripe() {
      stripe ??= new Stripe(requireEnv("STRIPE_SECRET_KEY"));
      return stripe;
    },
    stripeWebhookSecret: () => requireEnv("STRIPE_WEBHOOK_SECRET"),
    rateLimitSecret: () => process.env.RATE_LIMIT_SECRET?.trim() || undefined,
    stripeConnectWebhookSecret: () => process.env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim() || undefined,
    // A literal process.env.NEXT_PUBLIC_… reference: Next inlines it at build time, so the server checks the
    // same value the browser's bundle was built with.
    stripePublishableKey: () => {
      if (stripeSecretKeyMode(process.env.STRIPE_SECRET_KEY) === "test" && !testPaymentsAllowed(process.env)) {
        // Its payments wouldn't be fulfilled (stripeWebhook), so none is started.
        console.error("Card payments are off: STRIPE_SECRET_KEY is a test key on the production deployment.");
        return undefined;
      }
      return matchingPublishableKey(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY, process.env.STRIPE_SECRET_KEY);
    },
    stripeKeyMode: () => stripeSecretKeyMode(process.env.STRIPE_SECRET_KEY),
    testPaymentsAllowed: () => testPaymentsAllowed(process.env),
    siteUrl: () => requireEnv("NEXT_PUBLIC_SITE_URL").replace(/\/+$/, ""),
    // Without SMTP, sending fails (and is logged) rather than silently
    // succeeding, so the order's tickets_emailed_at stays null.
    sendEmail:
      smtp ??
      (async () => {
        throw new Error("SMTP isn't configured (SMTP_HOST etc.)");
      }),
    defer(task) {
      after(async () => {
        try {
          await task();
        } catch (err) {
          console.error("Deferred task failed:", redactForLog(err instanceof Error ? err.message : "unknown error"));
        }
      });
    },
    cronSecret: () => process.env.CRON_SECRET || undefined,
    delayedPayouts: () => process.env.DELAYED_PAYOUTS?.trim() === "1",
    ticketHoldsOff: () => process.env.TICKET_HOLDS_OFF?.trim() === "1",
    proBilling: () => proBillingFromEnv(process.env),
    clipStorage() {
      if (clipStorage === undefined) clipStorage = createClipStorage() ?? null;
      return clipStorage ?? undefined;
    },
    albumStorage() {
      if (albumStorage === undefined) albumStorage = createObjectStorage(process.env) ?? null;
      return albumStorage ?? undefined;
    },
    authAdmin() {
      if (authAdmin === undefined) authAdmin = createAuthAdmin() ?? null;
      return authAdmin ?? undefined;
    },
    adminNotifyEmails() {
      if (adminNotifyEmails === undefined) {
        const parsed = parseAdminNotifyEmails(process.env.ADMIN_NOTIFY_EMAILS);
        // How many, never which: they're addresses.
        if (parsed.ignored > 0) console.warn(`ADMIN_NOTIFY_EMAILS: ignored ${parsed.ignored} invalid or extra entries.`);
        adminNotifyEmails = parsed.emails;
      }
      return adminNotifyEmails;
    },
    opsAlertEmail() {
      const address = process.env.OPS_ALERT_EMAIL?.trim();
      if (!address) return undefined;
      if (!isPlainEmailAddress(address)) {
        console.error("OPS_ALERT_EMAIL isn't one plain email address: ops alerts aren't being emailed.");
        return undefined;
      }
      return address;
    },
    googleWallet() {
      if (googleWallet === undefined) googleWallet = loadWalletConfig("Google Wallet", () => googleWalletConfigFromEnv()) ?? null;
      return googleWallet ?? undefined;
    },
    appleWallet,
    places() {
      if (places === undefined) places = createPlaces(process.env.GOOGLE_MAPS_API_KEY) ?? null;
      return places ?? undefined;
    },
    salesMail() {
      if (salesMail === undefined) salesMail = createSalesMail(process.env) ?? null;
      return salesMail ?? undefined;
    },
    salesClaude() {
      if (salesClaude === undefined) salesClaude = createSalesClaude(process.env) ?? null;
      return salesClaude ?? undefined;
    },
    siteAddresses: () => addressesIn([process.env.EMAIL_FROM, SUPPORT_EMAIL].filter(Boolean).join(", ")),
    smtpLogin: () => process.env.SMTP_USER?.trim().toLowerCase() || undefined,
    emailDomainChecks: () => process.env.EMAIL_DOMAIN_CHECKS?.trim().toLowerCase() !== "off",
    mailDomain: createMailDomainLookup(),
    appleSignIn() {
      if (appleSignIn === undefined) appleSignIn = createAppleSignIn() ?? null;
      return appleSignIn ?? undefined;
    },
    eventReminderFromHour() {
      if (reminderFromHour === undefined) {
        const parsed = parseEventReminderFromHour(process.env.EVENT_REMINDER_FROM_HOUR);
        if (parsed.invalid) {
          console.warn(`EVENT_REMINDER_FROM_HOUR isn't a whole hour from 0 to 23: using ${parsed.hour}.`);
        }
        reminderFromHour = parsed.hour;
      }
      return reminderFromHour;
    },
    revalidateEventPages() {
      try {
        revalidatePath(EVENT_PAGE_ROUTE, "page");
        // The home page's HTML holds the same events (app/page.tsx).
        revalidatePath("/", "page");
        // So is /events' first page (lib/server/events-page.ts): dropped at once, so the next visit reads it afresh.
        revalidateTag(EVENTS_FEED_TAG, { expire: 0 });
      } catch (err) {
        // The change itself is saved; the pages catch up within EVENT_PAGE_REVALIDATE_SECONDS.
        console.error("Event pages not revalidated:", redactForLog(err instanceof Error ? err.message : "unknown error"));
      }
    },
  };
  return cached;
}
