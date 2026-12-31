import { browserOptedOut, type OrganiserCtaLocation } from "@/lib/analytics";
import { sanitizeUrl } from "@/lib/analytics-privacy";
import { isApiConfigured } from "@/lib/api/client";
import type { CustomerOrder } from "@/lib/api/types";
import { CITY_PAGE_PATHS } from "@/lib/city-pages";
import { LISTING_PAGE_PATHS } from "@/lib/listing-pages";
import { orderFingerprint, orderIdInUrl, sha256Hex } from "@/lib/order-fingerprint";

/**
 * Google Tag Manager, for Google Analytics and Google Ads conversions
 * (docs/architecture.md, "Google Tag Manager"). The GA4 and Ads tags
 * themselves are set up inside the GTM container, with built-in tag types
 * only: nothing here allows custom HTML tags (no 'unsafe-inline' anywhere).
 *
 * OFF unless NEXT_PUBLIC_GTM_ID is a container id (GTM-…), and then only in
 * live mode, never on a Vercel preview or development deployment, and never
 * for a browser that sends Do Not Track or Global Privacy Control. Only
 * public pages load it (isGoogleTagPath), plus the order page straight after
 * this tab paid for the order (to report the sale). What Google is told about
 * the address is cleaned (googleTagPageLocation), and the sale carries no
 * order id, ticket code, name, email or phone number (purchaseEvent).
 */

/** A GTM container id, as Google issues them. */
export const GOOGLE_TAG_ID = /^GTM-[A-Z0-9]+$/;

/** GTM's loader. */
export const GOOGLE_TAG_SCRIPT = "https://www.googletagmanager.com/gtm.js";

export interface GoogleTagEnv {
  NEXT_PUBLIC_GTM_ID?: string;
  /** Vercel's own: "production", "preview" or "development". Unset off Vercel. */
  VERCEL_ENV?: string;
  /** The same, as Vercel exposes it to the browser bundle (when its system variables are exposed). */
  NEXT_PUBLIC_VERCEL_ENV?: string;
}

/**
 * The container id to load, or null: a valid id, live mode, and not a Vercel
 * deployment other than production (previews and development never load it).
 */
export function googleTagId(env: GoogleTagEnv, liveMode: boolean): string | null {
  if (!liveMode) return null;
  const id = env.NEXT_PUBLIC_GTM_ID?.trim();
  if (!id || !GOOGLE_TAG_ID.test(id)) return null;
  const vercelEnv = env.VERCEL_ENV?.trim() || env.NEXT_PUBLIC_VERCEL_ENV?.trim();
  if (vercelEnv && vercelEnv !== "production") return null;
  return id;
}

/** This build's container id, or null (read where the variables are inlined: the layout and the browser bundle). */
export function configuredGoogleTagId(): string | null {
  return googleTagId(
    {
      NEXT_PUBLIC_GTM_ID: process.env.NEXT_PUBLIC_GTM_ID,
      VERCEL_ENV: process.env.VERCEL_ENV,
      NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
    },
    isApiConfigured,
  );
}

/** The order page: the tag loads there only for the tab that just paid for the order (googleTagMayLoadForOrder). */
export const PURCHASE_PATH = "/checkout/success";

/** Public pages with no person, ticket or token in their address. */
const PUBLIC_PAGES: ReadonlySet<string> = new Set([
  "/",
  "/events",
  "/search",
  "/map",
  "/swipe",
  "/community",
  "/about",
  "/help",
  "/pricing",
  "/privacy",
  "/terms",
  "/purchase-terms",
  "/refunds",
  "/organisers",
  "/organisers/apply",
  // The Australia pages (/art, /free: lib/listing-pages.ts), each a fixed address with nothing personal in it.
  ...LISTING_PAGE_PATHS,
  // The city pages (/melbourne, /melbourne/art: lib/city-pages.ts), each exactly: nothing else under them loads it.
  ...CITY_PAGE_PATHS,
]);
/** /organisers/{segment} is an organiser's public page, except these. */
const ORGANISER_PRIVATE = new Set(["join", "submit"]);

/**
 * Whether a page may load the tag: an allowlist, so a new page stays out until
 * it's added. Event pages (and their seat and share pages) and organisers'
 * public pages are in; accounts, tickets, admin, the organiser dashboard,
 * messages, sign-in, invites, waitlist and holder-message links, the door
 * scanner and every checkout page are out. The order page is decided apart
 * (PURCHASE_PATH).
 */
export function isGoogleTagPath(pathname: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (PUBLIC_PAGES.has(path)) return true;
  const segments = path.split("/").slice(1);
  if (segments[0] === "events" && segments.length >= 2 && segments.length <= 3) {
    return segments.length === 2 || segments[2] === "seats" || segments[2] === "share";
  }
  if (segments[0] === "organisers" && segments.length === 2) return !ORGANISER_PRIVATE.has(segments[1]);
  return false;
}

/** Google's ad click ids: kept in the address Google sees, so a sale is credited to the ad. */
const AD_CLICK_PARAMS = ["gclid", "gbraid", "wbraid", "dclid"] as const;
const AD_CLICK_VALUE = /^[A-Za-z0-9_-]{1,256}$/;

/**
 * The address Google may see for `href`: the shared analytics rules (lib/analytics-privacy.ts sanitizeUrl:
 * people's ids and ticket codes out of the path, only utm_* kept in the query) plus Google's ad click ids.
 * Never an order id (`session_id`), token, suburb or search words. A page that doesn't load the tag
 * (one reached by an in-app link after it loaded) is only its first path segment.
 */
export function googleTagPageLocation(href: string): string {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return "";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "";
  if (!isGoogleTagPath(url.pathname) && url.pathname !== PURCHASE_PATH) {
    return `${url.origin}/${url.pathname.split("/")[1] ?? ""}`;
  }
  const clean = new URL(sanitizeUrl(url.href));
  for (const name of AD_CLICK_PARAMS) {
    const value = url.searchParams.get(name);
    if (value && AD_CLICK_VALUE.test(value)) clean.searchParams.set(name, value);
  }
  return clean.href;
}

/** The sale's id for Google: one-way from the order id, never the order's reference or id, so Google can dedupe but not look it up. */
export function transactionIdFor(orderId: string): string {
  return sha256Hex(`sheltuh/google-tag-transaction/v1:${orderId}`).slice(0, 32);
}

export interface GoogleItem {
  /** The event's public slug (its address on the site). */
  item_id: string;
  item_name: string;
  quantity: number;
}

export interface PurchaseEvent {
  event: "purchase";
  ecommerce: {
    transaction_id: string;
    /** What the buyer paid, in dollars, all-inclusive (the server's order total). */
    value: number;
    currency: "AUD";
    items: GoogleItem[];
  };
}

export interface BeginCheckoutEvent {
  event: "begin_checkout";
  ecommerce: { currency: "AUD"; items: GoogleItem[] };
}

function item(eventSlug: string | undefined, eventTitle: string, quantity: number): GoogleItem {
  return { item_id: eventSlug || "event", item_name: eventTitle, quantity };
}

/**
 * The GA4 `purchase` for a paid order, from the server's order (its all-inclusive total), or null: not paid,
 * or free. Free orders aren't reported: a free booking isn't a sale, and counting it would teach Ads to buy
 * free sign-ups. Nothing personal: no name, email, phone, order reference or ticket code.
 */
export function purchaseEvent(
  orderId: string,
  order: Pick<CustomerOrder, "status" | "eventSlug" | "eventTitle" | "totalCents" | "tickets">,
): PurchaseEvent | null {
  if (order.status !== "paid" || !(order.totalCents > 0) || order.tickets.length === 0) return null;
  return {
    event: "purchase",
    ecommerce: {
      transaction_id: transactionIdFor(orderId),
      value: order.totalCents / 100,
      currency: "AUD",
      items: [item(order.eventSlug, order.eventTitle, order.tickets.length)],
    },
  };
}

export function beginCheckoutEvent(event: { slug?: string; title: string }, quantity: number): BeginCheckoutEvent {
  return { event: "begin_checkout", ecommerce: { currency: "AUD", items: [item(event.slug, event.title, quantity)] } };
}

// ---------------------------------------------------------------------------
// In the browser
// ---------------------------------------------------------------------------

type DataLayerWindow = Window & { dataLayer?: unknown[] };

/** Whether this browser may get the tag at all: configured, and no Do Not Track / Global Privacy Control. */
export function googleTagActive(): boolean {
  return typeof window !== "undefined" && configuredGoogleTagId() !== null && !browserOptedOut();
}

function dataLayer(): unknown[] {
  const w = window as DataLayerWindow;
  w.dataLayer = w.dataLayer ?? [];
  return w.dataLayer;
}

/** Adds a message to GTM's data layer (read when GTM loads, or at once once it has). */
export function pushDataLayer(message: Record<string, unknown>): void {
  dataLayer().push(message);
}

/**
 * gtag('set', …) through the data layer: Google's tags in the container take these settings. Must be an
 * `arguments` object (an array isn't read as a command), hence the function expression.
 */
function gtagSet(settings: Record<string, unknown>): void {
  const gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params -- Google's tags only read commands pushed as an `arguments` object.
    dataLayer().push(arguments);
  } as (...args: unknown[]) => void;
  gtag("set", settings);
}

/**
 * The address Google's tags report for the page now open (googleTagPageLocation): as a gtag setting, and as
 * `page_location` in the data layer for the container's Google tag to read. Plus `sheltuh_page_view` on pages
 * that load the tag, for the container's page view trigger (client-side navigations included).
 */
export function notePageForGoogleTag(href: string, pathname: string, counted: boolean): void {
  const location = googleTagPageLocation(href);
  gtagSet({ page_location: location });
  pushDataLayer({ page_location: location });
  if (counted) pushDataLayer({ event: "sheltuh_page_view", page_location: location, page_path: new URL(location).pathname });
}

/** GTM's start marker, as Google's install snippet pushes it just before loading gtm.js. */
export function startGoogleTag(): void {
  pushDataLayer({ "gtm.start": Date.now(), event: "gtm.js" });
}

/**
 * sessionStorage: fingerprints (lib/order-fingerprint.ts, never the order id) of paid orders this tab started
 * checkout for, and of those already reported to Google, so a sale is pushed once, and only from the tab that
 * paid: the order page opened again (from the email, on reload, at the door) never reports it again.
 */
const STARTED_KEY = "sheltuh:gtag-checkout:v1";
const REPORTED_KEY = "sheltuh:gtag-purchase:v1";
const LIST_LIMIT = 20;
const memory = new Map<string, string[]>();

function readList(key: string): string[] {
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return memory.get(key) ?? [];
  }
}

function writeList(key: string, ids: string[]): void {
  const kept = ids.slice(-LIST_LIMIT);
  memory.set(key, kept);
  try {
    window.sessionStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // Storage unavailable: this page load only.
  }
}

/**
 * Checkout began on an event page or the seat picker: `begin_checkout`, and, for a paid order headed for
 * payment, a note that this tab started it (so its order page may report the sale). Does nothing while off.
 */
export function googleTagCheckoutStarted(
  checkout: { url?: string; orderId?: string },
  event: { slug?: string; title: string },
  quantity: number,
  free: boolean,
): void {
  if (!googleTagActive()) return;
  pushDataLayer({ ecommerce: null });
  pushDataLayer({ ...beginCheckoutEvent(event, quantity) });
  if (free) return;
  const orderId = checkout.orderId ?? (checkout.url ? orderIdInUrl(checkout.url) : null);
  if (!orderId) return;
  const id = orderFingerprint(orderId);
  const started = readList(STARTED_KEY);
  if (!started.includes(id) && !readList(REPORTED_KEY).includes(id)) writeList(STARTED_KEY, [...started, id]);
}

/**
 * A "Create your event" button on the For organisers page was pressed: `organiser_cta_click` with which one
 * (`cta_location`), nothing about who. Does nothing while off.
 */
export function googleTagOrganiserCtaClick(location: OrganiserCtaLocation): void {
  if (!googleTagActive()) return;
  pushDataLayer({ event: "organiser_cta_click", cta_location: location });
}

/**
 * An organiser application was accepted (a new one, or a rejected one sent again): `organiser_application_submitted`,
 * with no name, email or id. Does nothing while off.
 */
export function googleTagOrganiserApplicationSubmitted(resubmitted: boolean): void {
  if (!googleTagActive()) return;
  pushDataLayer({ event: "organiser_application_submitted", resubmitted });
}

/** Whether the order page for `orderId` may load the tag: this tab started its checkout, or reported its sale. */
export function googleTagMayLoadForOrder(orderId: string | null): boolean {
  if (!orderId) return false;
  const id = orderFingerprint(orderId);
  return readList(STARTED_KEY).includes(id) || readList(REPORTED_KEY).includes(id);
}

/**
 * The order page shows a paid order: `purchase` once, if this tab started its checkout and hasn't reported
 * it yet. Returns whether it pushed. Free and unpaid orders never push (purchaseEvent).
 */
export function reportGooglePurchase(
  orderId: string,
  order: Pick<CustomerOrder, "status" | "eventSlug" | "eventTitle" | "totalCents" | "tickets">,
): boolean {
  if (!googleTagActive()) return false;
  const id = orderFingerprint(orderId);
  const started = readList(STARTED_KEY);
  if (!started.includes(id)) return false;
  const reported = readList(REPORTED_KEY);
  if (reported.includes(id)) return false;
  const purchase = purchaseEvent(orderId, order);
  if (!purchase) return false;
  // Marked before the push: a second render, or a reload, never pushes it again.
  writeList(REPORTED_KEY, [...reported, id]);
  pushDataLayer({ ecommerce: null });
  pushDataLayer({ ...purchase });
  return true;
}
