import type { PostHog } from "posthog-js";
import { INGEST_PATH, resolveAnalyticsConfig, type AnalyticsConfig } from "@/lib/analytics-config";
import { earlyErrors } from "@/lib/early-errors";
import { inAppBrowserName } from "@/lib/in-app-browser";
import {
  browserOptsOut,
  DENIED_PROPERTIES,
  PERSONAL_QUERY_PARAMS,
  sanitizePathname,
  sanitizePostHogEvent,
  type PrivacySignals,
} from "@/lib/analytics-privacy";
import { orderFingerprint, orderIdInUrl } from "@/lib/order-fingerprint";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { parseTrackingRef } from "@/lib/tracking-ref";
import type { CustomerOrder } from "@/lib/api/types";
import type { EventCategory } from "@/lib/types";
import type { TicketingMode } from "@/lib/ticketing";

/**
 * Usage analytics (PostHog): active users, retention and funnels
 * (docs/architecture.md, "Usage analytics (PostHog)").
 *
 * OFF unless NEXT_PUBLIC_POSTHOG_KEY is set, and then only in live mode (demo
 * mode never reports) and only for a browser that hasn't asked not to be
 * tracked (Do Not Track, Global Privacy Control). Off, every function here
 * does nothing and posthog-js isn't even downloaded.
 *
 * Everything sent is chosen here: no autocapture, no session recording, no
 * heatmaps, no input values. Uncaught errors are reported, cleaned first
 * (sanitizeExceptionList). People are identified only by their Supabase
 * user id (never an email, name or phone number), and the address of every
 * event is cleaned first (lib/analytics-privacy.ts). Properties are internal
 * slugs, uuids, counts and flags: never an order id, ticket code, token,
 * email or search words. Error reports are the exception: their message is
 * free text, redacted on a best-effort basis (redactErrorMessage).
 */

/** Every custom event and exactly the properties it carries. */
export interface AnalyticsEvents {
  /** A new account confirmed (email code), created from an invite link, or a first Google / Apple sign-in. */
  sign_up_completed: { signup_method: "email" | "invite" | "oauth" };
  signed_in: { signin_method: "password" | "oauth" };
  /** A live event page opened. `event_slug` is the public address of the event. */
  event_viewed: { event_slug: string; category: EventCategory; ticketing_mode: TicketingMode };
  /** Checkout began for an event (the order was created, or the confirmation link sent). */
  checkout_started: { event_slug: string; ticket_count: number; has_support: boolean; free: boolean };
  /**
   * The success page showed an order to the visit that checked out, once (never again from this browser). `value_aud` is what the buyer paid in dollars
   * (all-inclusive: 0 for a free order), so PostHog can sum revenue by campaign. No order id.
   */
  order_completed: { event_slug?: string; value_aud: number; ticket_count: number; has_support: boolean; free: boolean };
  favourite_added: { event_slug: string };
  organiser_followed: { organiser_id: string };
  whos_going_opted_in: { event_slug: string };
  map_near_me_used: Record<string, never>;
  /** Only whether there were words and a place: never what they were. */
  search_performed: { has_query: boolean; has_location: boolean };
  organiser_event_created: Record<string, never>;
  organiser_event_published: { event_slug: string };
  /** A "Create your event" button on the For organisers page (/organisers) was pressed: which one, never who. */
  organiser_cta_click: { cta_location: OrganiserCtaLocation };
  /** An organiser application was accepted by the API: a new one, or a rejected one sent again. Nothing about the applicant. */
  organiser_application_submitted: { resubmitted: boolean };
}

/** Where a "Create your event" button sits on the For organisers page: the hero, or the panel at the end. */
export type OrganiserCtaLocation = "hero" | "end";

export type AnalyticsEventName = keyof AnalyticsEvents;

/**
 * order_completed's properties for a paid order the success page shows: the event's slug, what the
 * buyer paid in dollars, how many tickets, and whether it was free or carried Support Sheltüh. The
 * order's reference and id are never in it.
 */
export function orderCompletedProperties(
  order: Pick<CustomerOrder, "eventSlug" | "totalCents" | "supportCents" | "tickets">,
): AnalyticsEvents["order_completed"] {
  return {
    ...(order.eventSlug ? { event_slug: order.eventSlug } : {}),
    value_aud: order.totalCents / 100,
    ticket_count: order.tickets.length,
    has_support: (order.supportCents ?? 0) > 0,
    free: order.totalCents === 0,
  };
}

/** Whether this browser asks not to be tracked (Do Not Track or Global Privacy Control). False outside a browser. */
export function browserOptedOut(): boolean {
  if (typeof window === "undefined") return false;
  const { doNotTrack } = window as Window & { doNotTrack?: unknown };
  return browserOptsOut(window.navigator as Navigator & PrivacySignals, doNotTrack);
}

/** The settings in effect, or null when analytics is off for this build (no key, or demo mode). */
export function analyticsConfig(): AnalyticsConfig | null {
  if (!isSupabaseConfigured) return null;
  return resolveAnalyticsConfig(process.env.NEXT_PUBLIC_POSTHOG_KEY, process.env.NEXT_PUBLIC_POSTHOG_HOST);
}

let client: Promise<PostHog> | null = null;

/**
 * The campaign parameters (utm_*) in the address the visit arrived at, read as the page boots (initAnalytics).
 * PostHog reads them from the address itself, but only when it starts, and it starts late (once the page has
 * settled): a visitor who taps through to another page first has left that address, and the campaign with it.
 * (The referrer needs no copy: document.referrer doesn't change as the visitor moves about the site.)
 */
const CAMPAIGN_PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"] as const;
const CAMPAIGN_VALUE_MAX = 200;
let arrivedWith: Record<string, string> = {};

function campaignIn(search: string): Record<string, string> {
  const params = new URLSearchParams(search);
  const found: Record<string, string> = {};
  for (const name of CAMPAIGN_PARAMS) {
    const value = params.get(name);
    if (value) found[name] = value.slice(0, CAMPAIGN_VALUE_MAX);
  }
  return found;
}

/**
 * Error reports: uncaught errors and unhandled promise rejections only, never console.error (which can
 * carry anything logged). Their message, stack and addresses are cleaned by before_send
 * (sanitizeExceptionList); no breadcrumbs are kept.
 */
const EXCEPTION_CAPTURE = {
  capture_unhandled_errors: true,
  capture_unhandled_rejections: true,
  capture_console_errors: false,
} as const;

/**
 * Starts PostHog, once, in the browser. Called from instrumentation-client.ts
 * before the app hydrates. Does nothing when analytics is off or the browser
 * says Do Not Track / Global Privacy Control (then nothing is downloaded or
 * sent). `start`: when to download and start it (instrumentation-client.ts
 * passes "once the page has settled", lib/page-settled.ts; by default at
 * once). Everything tracked before then waits for it (withClient), so no
 * page view or event is dropped; it's sent a little later.
 */
export function initAnalytics(start: Promise<void> = Promise.resolve()): void {
  if (client || typeof window === "undefined") return;
  const config = analyticsConfig();
  if (!config) return;
  if (browserOptedOut()) return;
  arrivedWith = campaignIn(window.location.search);
  client = start.then(() => startPostHog(config));
  // Analytics must never break the site: a blocked or failed load just leaves it off.
  client.catch(() => {
    client = null;
  });
}

/** Downloads and starts PostHog (initAnalytics, once its `start` has come). */
function startPostHog(config: AnalyticsConfig): Promise<PostHog> {
  // Error reports need PostHog's error-catching extension. It is bundled (it registers itself on window
  // as it loads) because PostHog may not fetch scripts at run time (below). It loads beside the SDK and
  // never holds it up: once it's in, error capture is (re)started. If it never loads, error reports
  // stay off and everything else works.
  const errorExtension = import("posthog-js/dist/exception-autocapture").then(
    () => true,
    () => false,
  );
  return import("posthog-js").then(({ default: posthog }) => {
    posthog.init(config.key, {
      // The first-party proxy (next.config.ts rewrites /ingest to PostHog), so ad blockers don't skew the numbers.
      api_host: INGEST_PATH,
      ui_host: config.uiHost,
      // People get a profile only once identified (by their user id, below).
      person_profiles: "identified_only",
      // We send pageviews and events ourselves, so nothing is captured that we didn't choose.
      capture_pageview: false,
      capture_pageleave: false,
      autocapture: false,
      rageclick: false,
      capture_dead_clicks: false,
      capture_heatmaps: false,
      capture_exceptions: EXCEPTION_CAPTURE,
      error_tracking: { captureExtensionExceptions: false, exception_steps: { enabled: false } },
      capture_performance: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_conversations: true,
      // No scripts are fetched from PostHog at run time (recorder, surveys, toolbar), and no feature-flag calls.
      disable_external_dependency_loading: true,
      advanced_disable_flags: true,
      // Should anything ever be captured from the page, never the words or attributes in it.
      mask_all_text: true,
      mask_all_element_attributes: true,
      // No cookie: a random id in this browser's local storage.
      persistence: "localStorage",
      disable_capture_url_hashes: true,
      respect_dnt: true,
      // Click ids and the like are never properties, and the values of query parameters that can
      // identify someone are masked in any address PostHog keeps itself ($initial_*, $session_entry_*,
      // and its copy in the browser's storage): the sanitiser below covers what is sent.
      mask_personal_data_properties: true,
      custom_personal_data_properties: [...PERSONAL_QUERY_PARAMS],
      property_denylist: [...DENIED_PROPERTIES],
      // The last stop before sending: /admin dropped, addresses cleaned (lib/analytics-privacy.ts).
      before_send: (event) => sanitizePostHogEvent(event),
    });
    // Where the visit came from, for marketing: PostHog itself keeps the utm_* parameters and the
    // referring domain. An in-app browser (Instagram, TikTok, Facebook…) is told apart here, as a
    // property of every event this visit (the user agent itself is not sent on).
    // The campaign the visit arrived with, when the address has changed since (PostHog has just read the
    // address as it is now): registered as PostHog registers the ones it reads itself, and cleaned the same
    // way before sending (sanitizePostHogEvent). PostHog's first-touch copies ($initial_*, $session_entry_*)
    // are its own reading of the address at this moment.
    // Never mixed with a campaign in the address now.
    const noneNow = Object.keys(campaignIn(window.location.search)).length === 0;
    if (noneNow && Object.keys(arrivedWith).length > 0) posthog.register(arrivedWith);
    const inApp = inAppBrowserName(window.navigator.userAgent);
    if (inApp) posthog.register({ in_app_browser: inApp });
    void errorExtension.then((loaded) => {
      if (loaded) posthog.startExceptionAutocapture(EXCEPTION_CAPTURE);
    });
    // Errors from before PostHog was up (it starts once the page has settled): reported now, cleaned by before_send
    // as any other. None unless they were being kept (lib/early-errors.ts).
    // As what they were: unhandled, at the time they happened (captureException would say handled, now).
    for (const error of earlyErrors()) {
      const properties = posthog.exceptions?.buildProperties(error.value ?? error.message, { handled: false });
      if (properties) posthog.capture("$exception", properties, { timestamp: new Date(error.at) });
    }
    return posthog;
  });
}

/** Runs `action` once PostHog is up; nothing when analytics is off. A failure is dropped: it's only analytics. */
function withClient(action: (posthog: PostHog) => void): void {
  client
    ?.then(action)
    .catch(() => {});
}

/** One custom event, typed so a property can't be added without being listed in AnalyticsEvents. */
export function track<K extends AnalyticsEventName>(name: K, properties: AnalyticsEvents[K]): void {
  withClient((posthog) => posthog.capture(name, properties));
}

/** A page view, for a route change (the App Router doesn't reload the page). The address sent is the path only. */
export function trackPageview(pathname: string): void {
  if (!client) return;
  // An organiser's tracking link (?ref=, lib/tracking-ref.ts): a short code, kept for this visit's events. Read
  // now, not when PostHog is up: it starts late, and the address may have moved on by then.
  const ref = parseTrackingRef(new URLSearchParams(window.location.search).get("ref"));
  withClient((posthog) => {
    if (ref) posthog.register_for_session({ tracking_ref: ref });
    posthog.capture("$pageview", {
      $current_url: `${window.location.origin}${sanitizePathname(pathname)}`,
      $pathname: sanitizePathname(pathname),
    });
  });
}

// ---------------------------------------------------------------------------
// An order this visit started
// ---------------------------------------------------------------------------

/**
 * sessionStorage: short fingerprints of the orders this tab started (checkout_started). The success
 * page (/checkout/success?session_id=…) is also the ticket page emailed to the buyer and opened again
 * later, from other browsers: order_completed counts only the visit that checked out, once.
 */
const STARTED_KEY = "sheltuh:analytics-checkout:v1";
const STARTED_LIMIT = 20;
const startedThisPage = new Set<string>();
/**
 * localStorage: fingerprints of the orders already reported, so an order is never reported twice from this
 * browser, whatever re-arms the note above (a confirm link pressed again, a second checkout attempt).
 */
const COMPLETED_KEY = "sheltuh:analytics-completed:v1";
const COMPLETED_LIMIT = 50;
const completedThisPage = new Set<string>();

/** A short fingerprint of `orderId`, so the order id itself isn't kept anywhere. */
const fingerprint = orderFingerprint;

function readStarted(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(STARTED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [...startedThisPage];
  }
}

function writeStarted(ids: string[]): void {
  startedThisPage.clear();
  for (const id of ids) startedThisPage.add(id);
  try {
    window.sessionStorage.setItem(STARTED_KEY, JSON.stringify(ids));
  } catch {
    // Storage unavailable: this page load only.
  }
}

function readCompleted(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(COMPLETED_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [...completedThisPage];
  }
}

function markCompleted(id: string): void {
  const ids = [...readCompleted().filter((item) => item !== id), id].slice(-COMPLETED_LIMIT);
  completedThisPage.clear();
  for (const item of ids) completedThisPage.add(item);
  try {
    window.localStorage.setItem(COMPLETED_KEY, JSON.stringify(ids));
  } catch {
    // Storage unavailable: this page load only.
  }
}

/**
 * Notes that this tab started checkout for an order, so its success page can report it: from the
 * checkout's `orderId`, or else the id in the address it leads to. Does nothing while analytics is off.
 */
export function rememberCheckoutStarted(checkout: { url: string; orderId?: string }): void {
  if (!client) return;
  const orderId = checkout.orderId ?? orderIdInUrl(checkout.url);
  if (!orderId) return;
  const id = fingerprint(orderId);
  // Already reported from this browser: nothing to arm.
  if (readCompleted().includes(id)) return;
  const ids = readStarted();
  if (!ids.includes(id)) writeStarted([...ids, id].slice(-STARTED_LIMIT));
}

/**
 * order_completed for `orderId`, only if this tab started that order's checkout, and then once: the
 * note is cleared when the event is handed to PostHog (not before, so an event that couldn't be sent
 * can be tried again). Someone opening the order's page from an email, on another device or days
 * later, isn't counted.
 */
export function trackOrderCompleted(orderId: string, properties: AnalyticsEvents["order_completed"]): void {
  const id = fingerprint(orderId);
  withClient((posthog) => {
    const ids = readStarted();
    if (!ids.includes(id)) return;
    // Reported before (the note was armed again): never twice.
    if (readCompleted().includes(id)) {
      writeStarted(ids.filter((item) => item !== id));
      return;
    }
    // Sent at once, not batched: buyers often close the page (or the in-app browser) seconds after
    // the confirmation shows, and a batched event is lost if that happens before PostHog's flush.
    posthog.capture("order_completed", properties, { send_instantly: true });
    markCompleted(id);
    writeStarted(ids.filter((item) => item !== id));
  });
}

// ---------------------------------------------------------------------------
// Who
// ---------------------------------------------------------------------------

/** Supabase user ids are uuids: anything else (an email, a name) is never sent as an identity. */
const USER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Links this browser's events to the signed-in account, by its Supabase user id only. */
export function identifyUser(userId: string): void {
  if (!USER_ID.test(userId)) return;
  withClient((posthog) => {
    if (posthog.get_distinct_id() === userId) return;
    // Someone else was signed in here before: forget them (and this browser's device id) first.
    if (posthog._isIdentified()) posthog.reset(true);
    posthog.identify(userId);
  });
}

/** Signing out: the next person on this browser starts fresh. Does nothing if nobody was identified. */
export function resetIdentity(): void {
  withClient((posthog) => {
    if (posthog._isIdentified()) posthog.reset(true);
  });
}

