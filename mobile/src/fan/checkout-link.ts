import {
  externalProviderLabel,
  formatFeedPriceParts,
  hasEnded,
  isSafeTicketUrl,
  quickBuyHref,
  quickBuyLabel,
  startingPrice,
  type QuickBuyLabel,
  type SheltuhEvent,
} from "~/shared";

/**
 * Where Get tickets goes until the app has its own checkout (B4): the web's, in an in-app browser. A
 * Sheltüh-ticketed event opens its page's ticket section (`/events/{slug}#tickets`) or, seated and on sale, its
 * seat page (`/events/{slug}/seats`), from the web's quickBuyHref; a valid tracking code the app was opened with
 * rides along as `?ref=`, so the web credits the sale. An external event opens its host's ticket site, https only.
 */
export type TicketTarget =
  | { kind: "checkout"; url: string; label: QuickBuyLabel; buttonLabel: string }
  | {
      kind: "external";
      url: string;
      label: QuickBuyLabel;
      buttonLabel: string;
      /** Where the button goes, by name: "Ticketmaster", or "the host’s site" for a site that isn't a known one. */
      site: string;
    };

/** The web's fallback for an unknown ticketing site names the organiser; the app says "host" (docs/design/app-fan-b1.md §8). */
const ORGANISER_SITE = "the organiser's site";

/** An external event's ticketing site, by name ("Humanitix", "Ticketmaster"), or "the host’s site". */
export function externalSiteName(event: SheltuhEvent): string {
  const provider = externalProviderLabel(event);
  return provider === ORGANISER_SITE ? "the host’s site" : provider;
}

/** "Tickets are sold on Ticketmaster." (or "the host’s site"): said on the page and over an external event's button. */
export function externalTicketsText(event: SheltuhEvent): string {
  return `Tickets are sold on ${externalSiteName(event)}.`;
}

/** The web page `path` (with any #fragment) on `origin`, with `ref` before the fragment. */
export function withRef(origin: string, path: string, ref: string | null): string {
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  return `${origin}${base}${ref ? `?ref=${encodeURIComponent(ref)}` : ""}${hash}`;
}

/**
 * The buy button's words: "Buy tickets · From A$24.88", "Choose seats · From A$31.80" (the all-inclusive starting
 * price, from the shared lib/pricing), or the label alone ("Free tickets", "Join waitlist", an external event
 * without its host's price).
 */
export function buyButtonLabel(event: SheltuhEvent, label: QuickBuyLabel): string {
  if (label !== "Buy tickets" && label !== "Choose seats") return label;
  const amount = formatFeedPriceParts(event)?.amount;
  const price = amount ? startingPrice(amount) : null;
  return price && price.startsWith("From ") ? `${label} · ${price}` : label;
}

/**
 * Get tickets for `event`, or null for no button: ended, no ticket types yet, or an external event whose ticket
 * link isn't https. `ref`: an already-checked tracking code (parseTrackingRef), or null.
 */
export function ticketTarget(event: SheltuhEvent, origin: string, ref: string | null, now: Date): TicketTarget | null {
  if (hasEnded(event, now)) return null;
  const label = quickBuyLabel(event, now);
  if (!label) return null;
  const buttonLabel = buyButtonLabel(event, label);
  if (event.ticketingMode === "external") {
    return isSafeTicketUrl(event.externalTicketUrl)
      ? { kind: "external", url: event.externalTicketUrl, label, buttonLabel, site: externalSiteName(event) }
      : null;
  }
  return { kind: "checkout", url: withRef(origin, quickBuyHref(event), ref), label, buttonLabel };
}
