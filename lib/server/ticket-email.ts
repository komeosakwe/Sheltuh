import { eventPublicLink, inviteText, tellAFriendLinks } from "./share-email";
import { googleCalendarUrl, outlookCalendarUrl, type CalendarEvent } from "@/lib/calendar";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { eventCalendarPath, organiserPageLink } from "@/lib/event-url";
import { calculateOrderSummary } from "@/lib/fees";
import { BEFORE_YOU_GO_TITLE } from "@/lib/before-you-go";
import { eventSpansDays, formatAudExact, formatDayMonth, formatEventDateShort, formatEventTime } from "@/lib/format";
import { directionsHref } from "@/lib/maps";
import { placeName, placeNameParts } from "@/lib/place";
import { DEFAULT_REFUND_POLICY, refundTermsLine } from "@/lib/refund-policy";
import { formatSeatLine, speakSeatLine } from "@/lib/seating/format";
import { SUPPORT_LABEL, SUPPORT_REFUND_NOTE } from "@/lib/support";
import { ticketNameWithGroup } from "@/lib/ticket-groups";
import { TICKET_CODE_PATTERN } from "@/lib/ticket-code";
import { ticketQrLabel } from "@/lib/ticket-qr";
import { ticketLastEntry } from "@/lib/ticket-times";
import { TICKET_TRANSFER_RULES } from "@/lib/ticket-transfer-rules";
import { ticketTransfersEnabled } from "@/lib/ticket-transfers-flag";
import { ticketVenue } from "@/lib/ticket-venue";
import { appleWalletDeviceNote, WALLET_BADGES } from "@/lib/wallet-badges";
import { cachedDateTimeFormat, PLATFORM_TIME_ZONE, zoneLabel, type StateCode } from "@/lib/time-zones";
import { subjectLine, type EmailMessage, type InlineImage } from "./email";
import { escapeHtml } from "./email-layout";
import { windowSeconds } from "./http";
import {
  KIT,
  type KitDetailRow,
  kitButtons,
  kitDetails,
  kitEventSummary,
  kitEventSummaryText,
  kitFooter,
  kitFooterText,
  kitHeader,
  kitHelp,
  kitHelpText,
  kitIntro,
  kitPage,
  kitStack,
  kitSummary,
  kitNotice,
  kitTellAFriend,
  KIT_TAGLINE,
} from "./email-kit";
import {
  MONO,
  SANS,
  TICKET_EMAIL_ASSETS,
  TICKET_EMAIL_COLOURS,
  TICKET_EMAIL_WALLET_BADGES,
  TICKET_PHONE_RULES,
  ticketAssetUrl,
  ticketWordmarkImage,
} from "./email-ticket-layout";
import { orderReference } from "./order-reference";
import { POSTER_QR_SHOWN_PX, ticketPosterQrPng } from "./qr-image";
import type { EventRecord, IssuedTicket, OrderRecord, TicketSeat, WalletAvailability } from "./types";

/**
 * The buyer's tickets email, sent once an order is paid (free orders
 * included): "You're in. Here's your ticket." (docs/design/ticket-email.md;
 * since Dec 2026 to Figma "Ticket email v3", FINAL 1201: the poster ticket).
 *
 * On the shared layout (lib/server/email-kit.ts, Latte's 1120 frames: a
 * white column on the customer cream, Instrument Sans and IBM Plex Mono with
 * Arial / Courier New fallbacks, bulletproof tables, light only); only the
 * poster ticket is this file's own (ticketCard, the site's FullTicket in
 * email-safe tables). Top to bottom: the wordmark; the "Order {reference} ·
 * Confirmed" eyebrow and the headline ("Hi, you're in. Here's your ticket.",
 * or "You're in." for a free order); a poster ticket for each ticket (up to
 * TICKET_EMAIL_MAX_FULL_TICKETS), each with its own QR: cream paper, the two
 * orange tabs, the event's square image, "Sat 14 Nov · 5–9 pm · Last entry 8
 * pm" and the address, a dotted perforation with a notch each side, the QR
 * (a PNG with its own white margin), "{name} · {type}  Backup code {code}",
 * a dashed rule, the big orange title, the event's line on the ticket, "Find
 * your place, find your people." and the teeth along its foot; with several,
 * "Ticket n of N · Alex Chen (you)" above each (a ticket already sent on
 * shows as sent, with no QR), then "Not arriving together? Send a friend
 * their ticket →" (the ticket page's `?send=n`; only while sending is open:
 * ticketSendingOpen) and, with two or more live tickets, the note about
 * them (otherTicketsNote; SCREENSHOT_NOTE with more than one QR shown); any
 * tickets past the cap a cream row each; the first live ticket's "Add to
 * Apple / Google Wallet" badges when the wallets are on (ticketWalletLinks),
 * captioned "Adds ticket n of N" when there are several; "View your ticket(s)" and "Manage order" (both the
 * order's ticket page, the link earlier emails carried); the date, venue,
 * event info and "Hosted by" rows (with Google / Apple / Outlook calendar
 * links, Get directions and the organiser's page); "Before you go" when the
 * organiser wrote it; the order summary (reference, order date, each line's
 * amount, the booking fee where itemised, Support Sheltüh, the total, and for
 * a paid order the refund policy with the shared Australian Consumer Law
 * sentence); "Going with friends?" (WhatsApp, Messages, Email, Share page);
 * "Need a hand?"; and the shared footer, whose reason says the buyer bought
 * (or, free, got) a ticket.
 *
 * Everything essential (event, when, where, each code and seat, the total) is
 * real text, so it reads the same with images blocked; every image has alt
 * text (`alt=""` on the decorative ones).
 *
 * An event that's no longer published (unpublished, back in draft or review,
 * or rejected) gets EVENT_UNLISTED_TEXT instead of its date, time, venue,
 * address, image and links, and no wallet buttons: the same rule as the
 * ticket page (toCustomerOrder in lib/server/records.ts) and the public event
 * routes. The outbox rebuilds the email from the live event on every attempt
 * and resend, so a resent email follows the rule as it stands then.
 *
 * Images: the wordmark and each shown ticket's QR (when its code is a real
 * one: lib/server/qr-image.ts ticketPosterQrPng), as inline PNG attachments
 * (`cid:`), built fresh on every attempt, nothing stored. Remote images, all
 * on the site's own origin and none carrying anything about the order or the
 * buyer: the icons and wallet badges (public/email/), and the event's own
 * image from the public, versioned `/api/events/{id}/image?v=…` route
 * (published events only, https sites only).
 *
 * Size: Gmail clips a message whose HTML passes 102KB. When the tickets would
 * take the HTML past TICKET_EMAIL_HTML_BUDGET (90KB: the largest order
 * checkout allows is 20 ticket types of 20 people), full tickets give way
 * only if even no rows fit, then as many rows as the space left takes; the
 * rest are one line pointing at the ticket page. The plain-text part has a
 * line for every ticket: the entry code for each full ticket (the ones with
 * a QR in the HTML), a "View" link for the rest.
 */

const MELBOURNE_TZ = PLATFORM_TIME_ZONE;

/** Gmail clips HTML over 102KB (inline images don't count): stay under this, with room to spare. */
export const TICKET_EMAIL_HTML_BUDGET = 90 * 1024;

// --- Dates and times (in the event's zone: Melbourne unless it has another) ---

/**
 * The zone an event's times are shown in (EventRecord.timeZone; absent:
 * Melbourne) and its state, which names the ACT's zone "Canberra time"
 * (zoneLabel). An EventRecord is one.
 */
export interface EventZone {
  timeZone?: string;
  state?: StateCode | null;
}

interface ZoneFormats {
  dayKey: Intl.DateTimeFormat;
  longDate: Intl.DateTimeFormat;
  longDateYear: Intl.DateTimeFormat;
  shortWeekday: Intl.DateTimeFormat;
  clock: Intl.DateTimeFormat;
  zoneName: Intl.DateTimeFormat;
}

/** The formatters for a zone (each built once per process: cachedDateTimeFormat). */
function formatsFor(timeZone: string): ZoneFormats {
  return {
    dayKey: cachedDateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }),
    longDate: cachedDateTimeFormat("en-AU", { timeZone, weekday: "long", day: "numeric", month: "long" }),
    longDateYear: cachedDateTimeFormat("en-AU", { timeZone, weekday: "long", day: "numeric", month: "long", year: "numeric" }),
    shortWeekday: cachedDateTimeFormat("en-AU", { timeZone, weekday: "short" }),
    clock: cachedDateTimeFormat("en-AU", { timeZone, hour: "numeric", minute: "2-digit", hour12: true }),
    zoneName: cachedDateTimeFormat("en-AU", { timeZone, timeZoneName: "short" }),
  };
}

const zoneOf = (where: EventZone) => where.timeZone ?? MELBOURNE_TZ;

function time(iso: string, where: EventZone): string {
  return formatsFor(zoneOf(where)).clock.format(new Date(iso)).toLowerCase();
}

/**
 * The zone as the email names it at `iso`: Melbourne's abbreviation alone
 * ("AEDT", as every email has always said it), any other zone's full label
 * ("Perth time (AWST)", "Canberra time (AEDT)", "Lord Howe Island time
 * (UTC+11:00)": zoneLabel), so a reader in another state knows whose time it is.
 */
function zone(iso: string, where: EventZone): string {
  const timeZone = zoneOf(where);
  if (timeZone !== MELBOURNE_TZ) return zoneLabel(timeZone, iso, where.state);
  return formatsFor(timeZone).zoneName.formatToParts(new Date(iso)).find((p) => p.type === "timeZoneName")?.value ?? "Melbourne time";
}

/** Whether an event runs past the day it starts on, in its zone (overnight or multi-day; an end at 12:00 am closes its start day). */
function spansDays(startIso: string, endIso: string | undefined, where: EventZone): boolean {
  return eventSpansDays(startIso, endIso, zoneOf(where));
}

/**
 * "Saturday 6 March 2027", or for several days "Friday 5 March – Saturday 6
 * March 2027": the days in the event's zone (`where`; Melbourne by default).
 */
export function formatTicketDate(startIso: string, endIso?: string, where: EventZone = {}): string {
  const { clock, dayKey, longDate, longDateYear } = formatsFor(zoneOf(where));
  const start = new Date(startIso);
  if (!endIso || !spansDays(startIso, endIso, where)) return longDateYear.format(start);
  const end = new Date(new Date(endIso).getTime() - (clock.format(new Date(endIso)) === "12:00 am" ? 60_000 : 0));
  const sameYear = dayKey.format(start).slice(0, 4) === dayKey.format(end).slice(0, 4);
  return `${sameYear ? longDate.format(start) : longDateYear.format(start)} – ${longDateYear.format(end)}`;
}

/**
 * "8:00 pm – 11:00 pm AEDT" for a same-day event in Melbourne ("8:00 pm –
 * 11:00 pm Perth time (AWST)" in Perth). An event that crosses midnight
 * (judged in its zone, not UTC) names the days: "9:00 pm (Fri) – 2:00 am
 * (Sat) AEDT".
 */
export function formatTicketTime(startIso: string, endIso?: string, where: EventZone = {}): string {
  const { shortWeekday } = formatsFor(zoneOf(where));
  const start = new Date(startIso);
  const tz = zone(startIso, where);
  if (!endIso) return `${time(startIso, where)} ${tz}`;
  const end = new Date(endIso);
  if (!spansDays(startIso, endIso, where)) return `${time(startIso, where)} – ${time(endIso, where)} ${tz}`;
  const endTz = zone(endIso, where);
  return `${time(startIso, where)} (${shortWeekday.format(start)}) – ${time(endIso, where)} (${shortWeekday.format(end)}) ${endTz === tz ? tz : `${tz} / ${endTz}`}`;
}

/**
 * When, as the ticket email shows it: the date in bold, then for a same-day
 * event its time range ("7:00 pm – 11:00 pm AEDT"), and for an overnight or
 * multi-day event its start and end on their own lines, each with its day and
 * its own zone (so a run across a daylight-saving change is right at both
 * ends): "Starts Friday 5 March, 9:00 pm AEDT" / "Ends Sunday 7 March, 4:00 pm AEDT".
 * In the event's zone (`where`; Melbourne by default).
 */
export function ticketWhen(startIso: string, endIso?: string, where: EventZone = {}): { date: string; lines: string[] } {
  const date = formatTicketDate(startIso, endIso, where);
  if (!endIso || !spansDays(startIso, endIso, where)) return { date, lines: [formatTicketTime(startIso, endIso, where)] };
  const { longDate } = formatsFor(zoneOf(where));
  const at = (iso: string) => `${longDate.format(new Date(iso))}, ${time(iso, where)} ${zone(iso, where)}`;
  return { date, lines: [`Starts ${at(startIso)}`, `Ends ${at(endIso)}`] };
}

export { orderReference };

// --- Links ---

/** The order's ticket page: /checkout/success for this order (the order id is its credential). */
export function ticketPageLink(siteUrl: string, orderId: string): string {
  return `${siteUrl}/checkout/success?session_id=${encodeURIComponent(orderId)}`;
}

/**
 * One ticket's "Add to … Wallet" route (lib/server/handlers/wallet.ts), by the
 * same capability as ticketPageLink. `ticketNumber` is the ticket's number in
 * the email and on the ticket page (1-based, ticket type then code), which is
 * the route's `?ticket=`; never the ticket's code.
 */
export function walletPassLink(siteUrl: string, orderId: string, provider: "apple" | "google", ticketNumber: number): string {
  return `${siteUrl}/api/orders/by-session/${encodeURIComponent(orderId)}/wallet/${provider}?ticket=${ticketNumber}`;
}

/** One wallet link: which wallet, the vendor's wording, and the pass route. */
export interface WalletLink {
  provider: "apple" | "google";
  label: string;
  href: string;
}

/** No wallet passes: buildTicketEmail's default, when the caller doesn't say which wallets are on. */
const NO_WALLET: WalletAvailability = { google: false, apple: false };

/**
 * Ticket `index`'s (0-based) wallet links for the email, Apple then Google,
 * or none: only for a paid order of a listed (published) event, the wallet
 * pass routes' own rule (walletEligible in ./handlers/orders.ts; they 404
 * otherwise), and only for the wallets `wallet` says are on (the outbox
 * passes Deps.googleWallet / appleWallet). The outbox rebuilds the email on
 * every attempt and resend, so the links follow the event and configuration
 * as they stand then.
 */
export function ticketWalletLinks(
  order: Pick<OrderRecord, "orderId" | "status">,
  event: Pick<EventRecord, "status">,
  siteUrl: string,
  wallet: WalletAvailability,
  index: number,
): WalletLink[] {
  if (order.status !== "paid" || event.status !== "published") return [];
  return [
    ...(wallet.apple ? [{ provider: "apple" as const, label: WALLET_BADGES.apple.label, href: walletPassLink(siteUrl, order.orderId, "apple", index + 1) }] : []),
    ...(wallet.google ? [{ provider: "google" as const, label: WALLET_BADGES.google.label, href: walletPassLink(siteUrl, order.orderId, "google", index + 1) }] : []),
  ];
}

/**
 * The event image's absolute URL for the email, or null: only for a
 * same-origin path (the API's `/api/events/{id}/image?v=…`) on an https site,
 * so a mail client (or Gmail's image proxy) can fetch it without signing in,
 * and never a URL pointing anywhere else.
 */
export function eventImageEmailUrl(siteUrl: string, imageUrl: string | undefined): string | null {
  if (!imageUrl || !imageUrl.startsWith("/") || imageUrl.startsWith("//") || imageUrl.includes("\\")) return null;
  let site: URL;
  try {
    site = new URL(siteUrl);
  } catch {
    return null;
  }
  if (site.protocol !== "https:") return null;
  const url = new URL(imageUrl, site.origin);
  return url.origin === site.origin ? url.href : null;
}

/**
 * "Get directions" (the event page's own link, lib/maps.ts directionsHref:
 * Google Maps, routing to the venue's linked Google place when it has one,
 * else the organiser's pin, else the venue's name and address), or null when
 * there's nothing to route to: no address or suburb, and no place or pin (a
 * venue name alone, like "Secret location", isn't enough).
 */
export function ticketDirectionsLink(
  event: Pick<EventRecord, "venueName" | "venueAddress" | "suburb"> & Partial<Pick<EventRecord, "state" | "location">>,
): string | null {
  const venueName = event.venueName?.trim() ?? "";
  const venueAddress = event.venueAddress?.trim() ?? "";
  const suburb = event.suburb?.trim() ?? "";
  const location = event.location;
  if (!venueAddress && !suburb && !location?.placeId && !location?.pin) return null;
  return directionsHref({
    venueName,
    venueAddress,
    suburb,
    ...(event.state ? { state: event.state } : {}),
    ...(location?.placeId ? { venuePlaceId: location.placeId } : {}),
    ...(location?.pin ? { venuePinned: true, coordinates: { lat: location.pin.lat, lng: location.pin.lng } } : {}),
  });
}

/**
 * What the email says, in place of the date, time, venue and address, when
 * the event isn't published any more (unpublished, back in draft or review,
 * or rejected): its details are no longer public, and may no longer be right.
 * The tickets still go out. The same rule as the ticket page (toCustomerOrder).
 */
export const EVENT_UNLISTED_TEXT = `This event is no longer listed. Contact ${SUPPORT_EMAIL} if you have questions.`;

// --- Times as the design writes them (docs/design/ticket-email.md §5.2) ---

interface Clock {
  hour: string;
  minute: string;
  meridiem: string;
}

/** "7:30 pm" in the event's zone, as its parts. */
function clock(iso: string, where: EventZone): Clock {
  const shown = time(iso, where);
  const match = /^(\d{1,2}):(\d{2})[\s  ]*([ap]m)$/.exec(shown);
  return match ? { hour: match[1], minute: match[2], meridiem: match[3] } : { hour: shown, minute: "", meridiem: "" };
}

/** "5" for 5:00, "7:30" for 7:30. */
const compact = (c: Clock) => (c.minute === "00" || c.minute === "" ? c.hour : `${c.hour}:${c.minute}`);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The ticket stub's TIME, as the design writes it: "5–9 pm" (one meridiem),
 * "7:30–11 pm", "11 am–2 pm", "5 pm" (no end), "9 pm–2 am" (overnight: the
 * day is in DATE). No spaces round the en dash; one before am / pm. An event
 * that runs a day or more shows its start alone (its days are in the When
 * row). In the event's zone (`where`; Melbourne by default).
 */
export function formatStubTime(startIso: string, endIso?: string, where: EventZone = {}): string {
  const start = clock(startIso, where);
  const alone = `${compact(start)} ${start.meridiem}`.trim();
  if (!endIso) return alone;
  const overnight = spansDays(startIso, endIso, where);
  if (overnight && new Date(endIso).getTime() - new Date(startIso).getTime() >= DAY_MS) return alone;
  const end = clock(endIso, where);
  if (!overnight && start.meridiem === end.meridiem) return `${compact(start)}–${compact(end)} ${end.meridiem}`;
  return `${alone}–${compact(end)} ${end.meridiem}`;
}

/**
 * The When row's time line: "5:00 – 9:00 pm AEDT" when both times share a
 * meridiem on the same day (the first one dropped, spaces round the en
 * dash), otherwise formatTicketTime ("11:00 am – 2:00 pm AEDT", "5:00 pm
 * AEDT"). An overnight or multi-day event keeps ticketWhen's Starts / Ends
 * lines instead.
 */
export function formatInfoTime(startIso: string, endIso?: string, where: EventZone = {}): string {
  if (!endIso || spansDays(startIso, endIso, where)) return formatTicketTime(startIso, endIso, where);
  const start = clock(startIso, where);
  const end = clock(endIso, where);
  if (start.meridiem !== end.meridiem || !start.minute) return formatTicketTime(startIso, endIso, where);
  return `${start.hour}:${start.minute} – ${end.hour}:${end.minute} ${end.meridiem} ${zone(startIso, where)}`;
}

/** The When row: the date, then its time line (or, overnight or multi-day, its Starts / Ends lines). */
export function ticketEmailWhen(startIso: string, endIso?: string, where: EventZone = {}): { date: string; lines: string[] } {
  const when = ticketWhen(startIso, endIso, where);
  return when.lines.length === 1 ? { date: when.date, lines: [formatInfoTime(startIso, endIso, where)] } : when;
}

// --- Places ---

/** The suburb as shown on its own ("Coburg North"), and the state ("VIC"), or null without a suburb. */
function suburbParts(event: Pick<EventRecord, "suburb" | "state">) {
  return placeNameParts(event.suburb ?? "", event.state);
}

/**
 * The Where row's address: "16 Catherine St, Coburg North VIC" (the suburb
 * left out when the address already names it, as the wallet pass does, and
 * the state left out when it's already there); with no street address, the
 * suburb as "Suburb, STATE" (placeName, owner decision D4); or "".
 */
export function ticketAddressLine(event: Pick<EventRecord, "venueAddress" | "suburb" | "state">): string {
  const address = event.venueAddress?.trim() ?? "";
  const parts = suburbParts(event);
  if (!address) return placeName(event.suburb ?? "", event.state);
  if (!parts) return address;
  const named = (text: string, word: string) => new RegExp(`(^|[\\s,])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[\\s,])`, "i").test(text);
  const withSuburb = named(address, parts.suburb) ? address : `${address}, ${parts.suburb}`;
  return named(withSuburb, parts.state) ? withSuburb : `${withSuburb} ${parts.state}`;
}

// --- QR codes ---

export interface TicketQr {
  /** The inline attachment's id and file name (never the code). */
  cid: string;
  filename: string;
  /** Shown width and height in CSS pixels, its 16px white margin included (the same on a phone). */
  px: number;
  alt: string;
  code: string;
}

/**
 * A QR's alt text: what it is, and what to do when it doesn't show (images
 * blocked or not loaded): the backup code printed beneath it.
 */
export function ticketQrAlt(code: string): string {
  return `${ticketQrLabel(code)}. If it doesn't show, use the backup code below.`;
}

/**
 * Where the ticket's QR goes, or null when the code isn't a real one (the
 * rule ticketQrMatrix applies). The PNG itself (the plain symbol on its own
 * white square, lib/server/qr-image.ts ticketPosterQrPng) is only made for
 * the cards the email shows (qrImage).
 */
export function ticketQr(code: string, index: number): TicketQr | null {
  if (typeof code !== "string" || !TICKET_CODE_PATTERN.test(code)) return null;
  return {
    cid: `ticket-qr-${index + 1}@sheltuh.com.au`,
    // Not the code: attachment names show up in mail previews, file lists and downloads, and the code is the ticket.
    filename: `ticket-${index + 1}-qr.png`,
    px: POSTER_QR_SHOWN_PX,
    alt: ticketQrAlt(code),
    code,
  };
}

/** The QR's inline PNG attachment. */
export function qrImage(qr: TicketQr): InlineImage[] {
  const image = ticketPosterQrPng(qr.code);
  return image ? [{ cid: qr.cid, contentType: "image/png", content: image.png, filename: qr.filename }] : [];
}

/**
 * The event's refund policy for the email (lib/refund-policy.ts), or null:
 * only for an order that cost something (nothing to refund on a free one), of
 * a listed event (the same rule as the ticket page's details), ticketed on
 * Sheltüh (another site's terms apply to an external event). The event is the
 * live one the outbox loads on every attempt (findEventById), so a resend
 * says the policy as it stands then; it can only have become more generous
 * since the order (an event with orders can't be tightened). A `days_before`
 * policy is said against the event's start and `now` (when the email is
 * built): the date and time refunds close, in the event's zone like the rest
 * of the email, or that they have (lib/refund-policy.ts, refundTermsLine).
 */
export function ticketEmailRefundPolicy(
  order: Pick<OrderRecord, "totalCents">,
  event: EventRecord,
  now: Date = new Date(),
): string | null {
  if (order.totalCents <= 0 || event.status !== "published" || event.ticketingMode === "external") return null;
  return refundTermsLine(event.refundPolicy ?? DEFAULT_REFUND_POLICY, event.refundDays, event.startsAt, {
    timeZone: zoneOf(event),
    now,
  });
}

/**
 * The order summary's lines: "{quantity} × {ticket type}" and what the buyer
 * paid for them, all in (lib/fees.ts's calculateOrderSummary, the function
 * checkout prices with). The amounts are left out (null) unless they add up
 * exactly to the total less any Support Sheltüh: the email never prints
 * numbers that disagree with its total.
 */
export function ticketEmailLineItems(order: Pick<OrderRecord, "lineItems" | "totalCents" | "supportCents">): { label: string; cents: number | null }[] {
  const lines = (order.lineItems ?? []).map((line) => ({
    label: `${line.quantity} × ${line.ticketTypeName}`,
    cents: calculateOrderSummary(line.unitPriceCents, line.quantity, line.feePolicy).totalCents,
  }));
  const support = order.supportCents && order.supportCents > 0 ? order.supportCents : 0;
  const adds = lines.reduce((sum, line) => sum + line.cents, 0) === order.totalCents - support;
  return lines.map((line) => ({ label: line.label, cents: adds ? line.cents : null }));
}

// --- HTML pieces (desktop values inline; the phone's in classes, lib/server/email-ticket-layout.ts) ---

const C = TICKET_EMAIL_COLOURS;

/** A text style: family, size / line height, weight, colour, and anything extra. */
const type = (family: "sans" | "mono", size: number, line: number, weight: number, colour: string, extra = "") =>
  `font-family:${family === "sans" ? SANS : MONO};font-size:${size}px;line-height:${line}px;font-weight:${weight};color:${colour}${extra ? `;${extra}` : ""}`;

/** A paragraph with no margin. `html` is trusted markup: escape anything dynamic first. */
const p = (html: string, style: string, cls = "") => `<p${cls ? ` class="${cls}"` : ""} style="margin:0;${style}">${html}</p>`;

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
const FULL = `${TABLE} width="100%"`;
const anchor = (href: string, label: string, style = "", extra = "") =>
  `<a href="${escapeHtml(href)}"${extra} style="color:${C.ink};text-decoration:underline;text-underline-offset:2px${style ? `;${style}` : ""}">${label}</a>`;
/** A link without an underline: the 1125 / 1201 frames' detail-row links ("Get directions ↗", "Contact organiser"). */
const bare = (href: string, label: string, extra = "") => `<a href="${escapeHtml(href)}"${extra} style="color:${C.ink};text-decoration:none">${label}</a>`;

/**
 * The order summary's consumer-guarantee line, word for word as Figma's (769:12126): the same right as
 * REFUND_ACL_STATEMENT (lib/refund-policy.ts, the site's wording), after the event's own refund terms.
 */
export const TICKET_EMAIL_ACL_STATEMENT =
  "You can still get a refund if the event is cancelled or significantly changed, as the Australian Consumer Law requires.";

/** A decorative hosted image (alt="") at its shown size. */
const deco = (src: string, width: number, height: number, extra = "", cls = "") =>
  `<img${cls ? ` class="${cls}"` : ""} src="${escapeHtml(src)}" width="${width}" height="${height}" alt="" style="display:block;border:0;width:${width}px;height:${height}px${extra ? `;${extra}` : ""}">`;

/** What every card of a listed event shows about it (none for an event that isn't listed). */
export interface CardEvent {
  title: string;
  imageUrl: string | null;
  /** The photo's subject, as CSS `object-position` ("40% 25%"), where the client crops it square. */
  imageFocus: string | null;
  /** "Sat 14 Nov" and "5–9 pm", in the event's zone. */
  date: string;
  time: string;
  /** The last entry as the ticket says it ("8 pm": lib/ticket-times.ts ticketLastEntry), or null. */
  lastEntry: string | null;
  /** "Interconnect Studio, 16 Catherine St, Coburg North VIC" (lib/ticket-venue.ts ticketLine), or "". */
  address: string;
  /** The event's own line on the ticket (EventRecord.ticketNote), or null. */
  ticketNote: string | null;
}

export interface CardInput {
  siteUrl: string;
  title: string;
  /** Null when the event isn't listed: no image, date line, address or ticket note. */
  event: CardEvent | null;
  code: string;
  /** The holder's name, first on the ticket's who line (the buyer's checkout name), when there is one. */
  holderName?: string;
  typeName: string;
  seat?: TicketSeat;
  qr: TicketQr | null;
  /**
   * The card's state (docs/architecture.md, "Ticket transfers"): `live` (the
   * default) shows the QR and code; `locked` (a ticket offer not yet accepted)
   * a faded, undecodable placeholder (TICKET_EMAIL_ASSETS.qrLocked) and
   * `lockedCaption`, and never any code; `sent` (a ticket its buyer sent on)
   * `sentLines` in their place, the photo washed out, no QR and no code.
   */
  state?: "live" | "locked" | "sent";
  lockedCaption?: string;
  sentLines?: { title: string; line: string };
}

/** The poster ticket's width in the 600px column (centred; the full column on a phone) and its sides (16 on a phone, `.tx`). */
export const TICKET_POSTER_WIDTH = 480;
const POSTER_SIDE = 24;
/** The event photo's shown width: the ticket less its sides. */
const POSTER_CONTENT_WIDTH = TICKET_POSTER_WIDTH - POSTER_SIDE * 2;
/** The narrowest the title gets: a 320px phone's column (288) less the ticket's 16px sides. */
const POSTER_PHONE_CONTENT_WIDTH = 256;

/** The title's face: Bootzy where the reader has it (it's never embedded: its licence is the site's only), else bold Instrument Sans / Arial. */
const DISPLAY = `Bootzy,${SANS}`;

/**
 * The closing title's size, desktop and phone, as the site's ticket steps it (FullTicket's titleFit: 52px for a
 * short title, a step down as it gets longer) and never wider than the ticket for its longest word (an average
 * bold glyph is about 0.62em). The phone size goes in ticketPhoneRules, so a long word fits a 320px screen.
 */
export function ticketTitleSizes(title: string): { desktop: number; phone: number } {
  const longestWord = Math.max(4, ...title.split(/\s+/).map((word) => [...word].length));
  const scale = title.length <= 14 ? 1 : title.length <= 28 ? 0.78 : title.length <= 48 ? 0.61 : 0.5;
  const fit = (base: number, width: number) => Math.max(14, Math.min(Math.round(base * scale), Math.floor(width / (longestWord * 0.62))));
  return { desktop: fit(52, POSTER_CONTENT_WIDTH), phone: fit(39, POSTER_PHONE_CONTENT_WIDTH) };
}

/** The ticket email's phone rules plus the title's phone size (every card in an email has the same title). */
export function ticketPhoneRules(title: string): string {
  const { phone } = ticketTitleSizes(title);
  return `${TICKET_PHONE_RULES}\n.tt{font-size:${phone}px!important;line-height:${Math.round(phone * 1.05)}px!important}`;
}

/** One cell of a row of plain colour (the tabs, the teeth): its width (px or %), height and colour, with nothing in it. */
const block = (width: string, height: number, colour: string, extra = "") =>
  `<td width="${width.replace("px", "")}" height="${height}" bgcolor="${colour}" style="width:${width};height:${height}px;background-color:${colour};font-size:0;line-height:0;mso-line-height-rule:exactly${extra ? `;${extra}` : ""}">&nbsp;</td>`;

/**
 * A V-notch cut into the paper's edge at the perforation, 14 x 28 in the colour behind the ticket (white), drawn
 * with borders (no image to block or recolour). Outlook for Windows draws borders on a div unreliably, so it gets
 * none: the dotted line alone.
 */
function notch(side: "left" | "right"): string {
  const point = side === "left" ? "border-left" : "border-right";
  return (
    `<td width="14" valign="middle" style="width:14px;font-size:0;line-height:0">` +
    `<!--[if !mso]><!--><div style="width:0;height:0;border-top:14px solid ${C.cream};border-bottom:14px solid ${C.cream};${point}:14px solid ${C.white};font-size:0;line-height:0"></div><!--<![endif]-->` +
    `</td>`
  );
}

/** The two orange tabs at the paper's top edge (the brand's two-dot mark, as the site's ticket has it): 24px squares, 26px apart, centred. */
const TABS =
  `<table ${TABLE} align="center"><tr>` +
  block("24px", 24, C.signal, "border-radius:6px") +
  `<td width="26" style="width:26px;font-size:0;line-height:0">&nbsp;</td>` +
  block("24px", 24, C.signal, "border-radius:6px") +
  `</tr></table>`;

/**
 * The bottom edge's teeth (the site's `ticket-teeth`: 16 x 8 notches every 32px, centred), cut out of the paper in
 * white: a row of cells whose widths are shares of the ticket's, so they scale with it on a phone. Only the notches
 * have a colour (the rest is the paper's own), and the markup is kept lean: it repeats on every ticket.
 */
const TEETH = (() => {
  const periods = TICKET_POSTER_WIDTH / 32;
  const pct = (px: number) => `${Number(((px / TICKET_POSTER_WIDTH) * 100).toFixed(3))}%`;
  const paper = (px: number) => `<td width="${pct(px)}"></td>`;
  const cut = `<td width="${pct(16)}" height="8" bgcolor="${C.white}" style="background-color:${C.white}"></td>`;
  const cells = [paper(8)];
  for (let i = 0; i < periods; i++) cells.push(cut, paper(i === periods - 1 ? 8 : 16));
  return `<table ${FULL} style="font-size:0;line-height:0;mso-line-height-rule:exactly"><tr style="font-size:0;line-height:0">${cells.join("")}</tr></table>`;
})();

/**
 * One poster ticket (Latte's "UI / Ticket · 1201", as the site's FullTicket draws it): cream paper, its top
 * corners rounded 16 and its bottom 8, with the two orange tabs at its top edge right over the event's square
 * photo; the date, time and last entry, and the full address (IBM Plex Mono 14); a dotted perforation with a
 * V-notch cut into each side; the QR (a PNG with its own white square and 16px margin, never recoloured); one
 * centred Mono 12 line with the holder and ticket type and, in orange, the backup code; the seat; a dashed rule;
 * the event's title, big and orange, centred; the event's line on the ticket; "Find your place, find your
 * people." on the right; and the teeth cut out of its foot.
 *
 * Email-safe: tables, `bgcolor` beside every background, inline styles (desktop values; the phone's are classes,
 * ticketPhoneRules), no web font needed (the fallbacks are Instrument Sans, Arial and Courier New), no
 * background images. Outlook for Windows squares the corners and leaves the notches out. The paper isn't forced
 * to stay cream in dark mode (a client may turn it grey); the QR, an image, keeps its white.
 */
export function ticketCard(card: CardInput): string {
  const { siteUrl, event, qr } = card;
  const state = card.state ?? "live";
  const side = (top: number, cls = "tx") => `class="${cls}" style="padding:${top}px ${POSTER_SIDE}px 0 ${POSTER_SIDE}px"`;
  const wrap = "overflow-wrap:break-word;word-wrap:break-word";
  const rows: string[] = [];
  rows.push(`<tr><td align="center" style="padding:0;font-size:0;line-height:0">${TABS}</td></tr>`);
  if (event?.imageUrl) {
    rows.push(
      `<tr><td ${side(0)}><div class="ei" style="max-height:${POSTER_CONTENT_WIDTH}px;overflow:hidden;border-radius:16px">` +
        `<img src="${escapeHtml(event.imageUrl)}" width="${POSTER_CONTENT_WIDTH}" alt="${escapeHtml(`Event image for ${card.title}`)}" style="display:block;border:0;width:100%;max-width:${POSTER_CONTENT_WIDTH}px;height:auto;aspect-ratio:1/1;object-fit:cover;${event.imageFocus ? `object-position:${event.imageFocus};` : ""}border-radius:16px;${state === "sent" ? "opacity:0.5;" : ""}${type("sans", 14, 20, 400, C.muted)}">` +
        `</div></td></tr>`,
    );
  }
  if (event) {
    const when = [event.date, event.time, event.lastEntry ? `Last entry ${event.lastEntry}` : ""].filter(Boolean).map(escapeHtml).join(" &middot; ");
    const lines = [when ? p(when, type("mono", 14, 20, 400, C.ink, wrap)) : "", event.address ? p(escapeHtml(event.address), type("mono", 14, 20, 400, C.ink, `padding-top:6px;${wrap}`)) : ""].join("");
    if (lines) rows.push(`<tr><td ${side(event.imageUrl ? 16 : 8)}>${lines}</td></tr>`);
  }
  rows.push(
    `<tr><td style="padding:16px 0 0 0"><table ${FULL}><tr>` +
      notch("left") +
      `<td class="pf" valign="middle" style="padding:0 10px"><div style="border-top:4px dotted ${C.ink};height:0;font-size:0;line-height:0">&nbsp;</div></td>` +
      notch("right") +
      `</tr></table></td></tr>`,
  );
  const who = [card.holderName ?? "", card.typeName].filter(Boolean).map(escapeHtml).join(" &middot; ");
  const whoLine = (after: string) =>
    who || after
      ? `<tr><td align="center" ${side(8)}>${p([who, after].filter(Boolean).join("&nbsp;&nbsp; "), type("mono", 12, 16, 400, C.ink, `text-align:center;${wrap}`))}</td></tr>`
      : "";
  const orange = (label: string) => `<span style="color:${C.signalText}">${label}</span>`;
  if (state === "locked") {
    // Figma 769:12323: the faded pattern with its lock tile, then one mono line: who, the type, "Accept to get your QR".
    rows.push(`<tr><td align="center" ${side(8)}>${deco(ticketAssetUrl(siteUrl, TICKET_EMAIL_ASSETS.qrLockedLock), 160, 160, "margin:0 auto")}</td></tr>`);
    rows.push(whoLine(card.lockedCaption ? `<span style="white-space:nowrap">${escapeHtml(card.lockedCaption)}</span>` : ""));
  } else if (state === "sent") {
    if (card.sentLines) {
      rows.push(
        `<tr><td align="center" ${side(24)}>${p(escapeHtml(card.sentLines.title), type("sans", 14, 20, 600, C.ink, `text-align:center;${wrap}`))}${p(escapeHtml(card.sentLines.line), type("sans", 14, 20, 400, C.muted, "text-align:center;padding-top:4px"))}</td></tr>`,
      );
    }
    rows.push(whoLine(""));
  } else if (qr) {
    rows.push(
      `<tr><td align="center" style="padding:8px 0 0 0;font-size:0;line-height:0"><img src="cid:${escapeHtml(qr.cid)}" width="${qr.px}" height="${qr.px}" alt="${escapeHtml(qr.alt)}" style="display:block;margin:0 auto;border:0;width:${qr.px}px;max-width:100%;height:auto;image-rendering:pixelated;-ms-interpolation-mode:nearest-neighbor;background-color:${C.white};${type("sans", 13, 18, 400, C.ink)}"></td></tr>`,
    );
    rows.push(whoLine(`<span style="white-space:nowrap">${orange("Backup code")}&nbsp;<span style="letter-spacing:0.04em">${escapeHtml(card.code)}</span></span>`));
  } else {
    rows.push(whoLine(`<span style="white-space:nowrap">${orange("Entry code")}&nbsp;<span style="font-weight:600;letter-spacing:0.04em;word-break:break-all">${escapeHtml(card.code)}</span></span>`));
  }
  if (card.seat) rows.push(`<tr><td align="center" ${side(4)}>${p(escapeHtml(formatSeatLine(card.seat)), type("mono", 12, 16, 400, C.ink, "text-align:center"))}</td></tr>`);
  const size = ticketTitleSizes(card.title).desktop;
  rows.push(
    `<tr><td ${side(16)}><table ${FULL}><tr><td style="border-top:2px dashed ${C.ink};padding:24px 0 0 0">` +
      p(escapeHtml(card.title), `font-family:${DISPLAY};font-size:${size}px;line-height:${Math.round(size * 1.05)}px;font-weight:700;color:${C.signal};letter-spacing:-0.02em;text-align:center;overflow-wrap:anywhere;word-wrap:break-word`, "tt") +
      `</td></tr></table></td></tr>`,
  );
  if (event?.ticketNote) rows.push(`<tr><td ${side(16)}>${p(escapeHtml(event.ticketNote), type("sans", 14, 20, 400, C.ink, wrap))}</td></tr>`);
  rows.push(`<tr><td ${side(16)}>${p(KIT_TAGLINE, type("mono", 12, 16, 400, C.signalText, "text-align:right"))}</td></tr>`);
  rows.push(`<tr><td style="padding:32px 0 0 0;font-size:0;line-height:0">${TEETH}</td></tr>`);
  return (
    `<table ${FULL}><tr><td align="center">` +
    `<!--[if mso]><table ${TABLE} width="${TICKET_POSTER_WIDTH}" align="center"><tr><td><![endif]-->` +
    `<table ${FULL} bgcolor="${C.cream}" class="ticket" style="width:100%;max-width:${TICKET_POSTER_WIDTH}px;background-color:${C.cream};border-radius:16px 16px 8px 8px;border-collapse:separate">\n` +
    rows.filter(Boolean).join("\n") +
    `\n</table>` +
    `<!--[if mso]></td></tr></table><![endif]-->` +
    `</td></tr></table>`
  );
}

/** The caption over the wallet badges of an order with several tickets: "Adds ticket 1 of 2". */
export function walletCaption(index: number, total: number): string {
  return `Adds ticket ${index + 1} of ${total}`;
}

/**
 * A ticket's wallet badges, under its card: the vendors' official artwork
 * (TICKET_EMAIL_WALLET_BADGES, hosted PNGs of their SVGs), Apple's then
 * Google's, both 48 tall at their own proportions (Figma 769:12112), centred
 * with a 16px gap, on a phone too. No colour behind
 * them (their corners are transparent), nothing over them, no effects. The
 * alt text is the vendor's wording, shown in black with images off. Their
 * links are ticketWalletLinks'. With `deviceNote` (the last card's row) and
 * Apple's on, Apple's note follows: how to add the pass from a device
 * without Wallet (Apple's badge rules). With several tickets a visible
 * caption over them says which ticket they add (walletCaption).
 */
function walletButtons(siteUrl: string, links: WalletLink[], index: number, total: number, deviceNote: boolean): string {
  if (links.length === 0) return "";
  const cell = (l: WalletLink) => {
    const badge = TICKET_EMAIL_WALLET_BADGES[l.provider];
    const name = total > 1 ? `${l.label}: ticket ${index + 1} of ${total}` : l.label;
    return (
      `<td align="center" valign="middle">` +
      `<a href="${escapeHtml(l.href)}"${total > 1 ? ` aria-label="${escapeHtml(name)}" title="${escapeHtml(name)}"` : ""} style="display:inline-block;text-decoration:none">` +
      `<img class="wb" src="${escapeHtml(ticketAssetUrl(siteUrl, badge.x2))}" srcset="${escapeHtml(ticketAssetUrl(siteUrl, badge.x3))} 3x" width="${badge.width}" height="${badge.height}" alt="${escapeHtml(l.label)}" style="display:block;border:0;width:${badge.width}px;max-width:100%;height:auto;${type("sans", 14, 20, 600, C.ink, "text-align:center")}">` +
      `</a></td>`
    );
  };
  const cells = links.map(cell);
  if (cells.length === 2) {
    cells[0] = cells[0].replace('<td align="center" valign="middle">', '<td align="center" valign="middle" style="padding-right:8px">');
    cells[1] = cells[1].replace('<td align="center" valign="middle">', '<td align="center" valign="middle" style="padding-left:8px">');
  }
  // With several tickets the badges sit under them all, so a visible caption says which ticket they add.
  const caption = total > 1 ? p(escapeHtml(walletCaption(index, total)), type("sans", 13, 16, 400, C.muted, "text-align:center;padding-bottom:12px")) : "";
  const row = `${caption}<table ${TABLE} align="center"><tr>${cells.join("")}</tr></table>`;
  if (!deviceNote || !links.some((l) => l.provider === "apple")) return row;
  return row + p(escapeHtml(appleWalletDeviceNote("email", 1)), type("sans", 13, 16, 400, C.muted, "text-align:center;padding-top:12px"));
}

/** Calendar links for the When row: Google, Apple (the event's .ics) and Outlook, each null when it can't be built. */
export function ticketCalendarLinks(event: EventRecord, siteUrl: string): { google: string | null; apple: string | null; outlook: string | null } {
  if (event.status !== "published" || !event.slug) return { google: null, apple: null, outlook: null };
  const site = siteUrl.replace(/\/+$/, "");
  const url = eventPublicLink(site, event.slug);
  const entry: CalendarEvent = {
    id: event.eventId,
    slug: event.slug,
    title: event.title,
    description: event.description ?? "",
    venueName: event.venueName ?? "",
    venueAddress: event.venueAddress ?? "",
    startsAt: event.startsAt,
    endsAt: event.endsAt,
  };
  return {
    google: googleCalendarUrl(entry, url),
    apple: `${site}${eventCalendarPath(event.slug)}`,
    outlook: outlookCalendarUrl(entry, url),
  };
}


/**
 * The order summary's amounts, as the design itemises them: each line at its
 * ticket price ("1 × Second release A$23.00") and the booking fee on its own
 * row, when those add up exactly to the order's subtotal and total; otherwise
 * each line's all-inclusive amount (ticketEmailLineItems) and no fee row. The
 * email never prints numbers that disagree with its total.
 */
export function ticketEmailSummaryLines(
  order: Pick<OrderRecord, "lineItems" | "totalCents" | "supportCents" | "subtotalCents" | "buyerFeeCents">,
): { lines: { label: string; cents: number | null }[]; bookingFeeCents: number | null } {
  const items = order.lineItems ?? [];
  const support = order.supportCents && order.supportCents > 0 ? order.supportCents : 0;
  const face = items.map((l) => ({ label: `${l.quantity} × ${l.ticketTypeName}`, cents: l.unitPriceCents * l.quantity }));
  const fee = Number.isInteger(order.buyerFeeCents) && order.buyerFeeCents >= 0 ? order.buyerFeeCents : null;
  const faceTotal = face.reduce((sum, l) => sum + l.cents, 0);
  if (items.length > 0 && fee !== null && faceTotal === order.subtotalCents && faceTotal + fee + support === order.totalCents) {
    return { lines: face, bookingFeeCents: fee > 0 ? fee : null };
  }
  return { lines: ticketEmailLineItems(order), bookingFeeCents: null };
}

/** "12 Nov 2026, 9:41 pm": when the order was placed, in the event's zone. */
export function ticketOrderDate(iso: string | undefined, where: EventZone = {}): string | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const day = cachedDateTimeFormat("en-AU", { timeZone: zoneOf(where), day: "numeric", month: "short", year: "numeric" });
  return `${day.format(new Date(iso))}, ${time(iso, where)}`;
}

/** "Interconnect Studio · Coburg North": the venue and its suburb, as the 1125 summary card's venue line. */
export function emailVenueLine(event: Pick<EventRecord, "venueName" | "suburb">): string {
  return [subjectLine(event.venueName ?? ""), subjectLine(event.suburb ?? "")].filter(Boolean).join(" · ");
}

/** "Sat 14 Nov · 5–9 pm", in the event's zone. */
export function emailDateLine(event: { startsAt: string; endsAt?: string } & EventZone): string {
  return `${formatEventDateShort(event.startsAt, zoneOf(event))} · ${formatStubTime(event.startsAt, event.endsAt, event)}`;
}

/** "13 Nov, 4:10 pm": when something happened, in a zone (Melbourne by default). */
export function emailDayTime(at: Date | string, where: EventZone = {}): string {
  const iso = typeof at === "string" ? at : at.toISOString();
  return `${formatDayMonth(iso, zoneOf(where))}, ${formatEventTime(iso, zoneOf(where))}`;
}

/** "Sat 14 Nov, 3:12 pm": a deadline, in a zone (Melbourne by default). */
export function emailWeekdayTime(at: Date | string, where: EventZone = {}): string {
  const iso = typeof at === "string" ? at : at.toISOString();
  return `${formatEventDateShort(iso, zoneOf(where))}, ${formatEventTime(iso, zoneOf(where))}`;
}

/**
 * The event as the 1125 customer frames show it ("Email / Event summary · 1125", kitEventSummary): the image (on
 * an https site), the title, "Sat 14 Nov · 5–9 pm" and "Interconnect Studio · Coburg North" (or `venueLine`), with
 * an optional "View event →" link and deadline band. Organiser-supplied text is cleaned with subjectLine.
 */
export function emailSummaryCard(
  event: EventRecord,
  siteUrl: string,
  options: { venueLine?: string; viewLink?: { label: string; href: string }; deadline?: string } = {},
): { html: string; text: string[] } {
  const card = {
    siteUrl,
    title: subjectLine(event.title),
    dateLine: emailDateLine(event),
    venueLine: options.venueLine ?? emailVenueLine(event),
    imageUrl: eventImageEmailUrl(siteUrl, event.imageUrl),
    ...(options.viewLink ? { viewLink: options.viewLink } : {}),
    ...(options.deadline ? { deadline: options.deadline } : {}),
  };
  return { html: kitEventSummary(card), text: kitEventSummaryText(card) };
}

/** The footer's reason line on the ticket email. */
export const TICKET_EMAIL_REASON = "You’re getting this email because you bought a ticket on Sheltüh.";
/** …and on a free order's (Latte's "Free ticket order" frame). */
export const TICKET_EMAIL_FREE_REASON = "You’re getting this email because you got a free ticket on Sheltüh.";

/**
 * What a ticket card shows about its event (CardEvent), or null when the
 * event isn't published (then only the title, type and code). Shared by the
 * ticket email and the ticket transfer emails (./ticket-transfer-email.ts).
 */
export function ticketCardEvent(event: EventRecord, siteUrl: string): CardEvent | null {
  if (event.status !== "published") return null;
  const where: EventZone = event;
  // Figma's poster line ends at the suburb ("…, Coburg North": 769:12111); the state is in the Where row.
  const venue = ticketVenue({
    unlisted: false,
    event: { venueName: event.venueName ?? "", venueAddress: event.venueAddress ?? "", suburb: event.suburb ?? "", ...(event.state ? { state: event.state } : {}) },
  });
  const note = event.ticketNote?.trim() ?? "";
  return {
    title: event.title,
    imageUrl: eventImageEmailUrl(siteUrl, event.imageUrl),
    imageFocus:
      event.imageFocus && Number.isFinite(event.imageFocus.x) && Number.isFinite(event.imageFocus.y)
        ? `${Number(event.imageFocus.x)}% ${Number(event.imageFocus.y)}%`
        : null,
    date: formatEventDateShort(event.startsAt, zoneOf(event)),
    time: formatStubTime(event.startsAt, event.endsAt, where),
    lastEntry: event.lastEntryAt ? ticketLastEntry(event.lastEntryAt, event.startsAt, event.endsAt, zoneOf(event)) : null,
    address: (venue?.ticketLine ?? "").replace(/,? (?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT|OT)$/, ""),
    ticketNote: note || null,
  };
}

/** A card's event lines as plain text: "Sat 14 Nov · 5–9 pm · Last entry 8 pm", the address, the ticket's line. */
export function ticketCardEventText(cardEvent: CardEvent): string[] {
  const when = [cardEvent.date, cardEvent.time, cardEvent.lastEntry ? `Last entry ${cardEvent.lastEntry}` : ""].filter(Boolean).join(" · ");
  return [when, cardEvent.address, cardEvent.ticketNote ?? ""].filter(Boolean);
}

/**
 * "Before you go", the box under the details (the 1125 / 1201 frames), when the organiser wrote one and the event
 * is listed: one line per row, the value alone as the frames draw it ("Doors open 5:00 pm · last entry 8:00 pm."),
 * the "Entry" row (the times) in IBM Plex Mono and the rest in Body/S. The plain text keeps each row's label.
 * Shared by the ticket email, the transfer emails and the free-ticket confirmation.
 */
export function ticketBeforeYouGo(event: EventRecord, extraLines: ReadonlyArray<string> = []): { html: string; text: string[] } {
  const items = event.status === "published" ? (event.beforeYouGo ?? []) : [];
  if (items.length === 0 && extraLines.length === 0) return { html: "", text: [] };
  return {
    html: kitNotice(BEFORE_YOU_GO_TITLE, [
      ...items.map((i) => (i.label.trim().toLowerCase() === "entry" ? { mono: escapeHtml(i.value) } : escapeHtml(i.value))),
      ...extraLines.map(escapeHtml),
    ]),
    text: ["", BEFORE_YOU_GO_TITLE.toUpperCase(), ...items.map((i) => `${i.label}: ${i.value}`), ...extraLines],
  };
}

/** The event detail rows (when, where, event info, the host) and their plain text, for a published event; empty otherwise. */
export function ticketDetails(event: EventRecord, siteUrl: string): { rows: KitDetailRow[]; text: string[] } {
  if (event.status !== "published") return { rows: [], text: [] };
  const when = ticketEmailWhen(event.startsAt, event.endsAt, event);
  const venueName = event.venueName?.trim() ?? "";
  const address = ticketAddressLine(event);
  const directions = ticketDirectionsLink(event);
  const eventLink = event.slug ? eventPublicLink(siteUrl, event.slug) : null;
  const calendar = ticketCalendarLinks(event, siteUrl);
  const host = event.organiserId ? subjectLine(event.organiserName ?? "") : "";
  const hostLink = host ? organiserPageLink(siteUrl, event.organiserId) : null;
  const calendarLinks = [
    calendar.google ? bare(calendar.google, "Google", ` title="Add to Google Calendar"`) : "",
    calendar.apple ? bare(calendar.apple, "Apple", ` title="Add to Apple Calendar"`) : "",
    calendar.outlook ? bare(calendar.outlook, "Outlook", ` title="Add to Outlook Calendar"`) : "",
  ].filter(Boolean);
  const rows: KitDetailRow[] = [
    {
      icon: "calendar",
      title: when.date,
      lines: when.lines,
      mono: true,
      ...(calendarLinks.length ? { linkHtml: `Add to calendar: ${calendarLinks.join(" &middot; ")}` } : {}),
    },
    ...(venueName || address
      ? [
          {
            icon: "pin" as const,
            title: venueName || address,
            lines: venueName && address ? [address] : [],
            mono: true,
            ...(directions ? { linkHtml: bare(directions, "Get directions&nbsp;&#8599;") } : {}),
          },
        ]
      : []),
    // "View event page": Latte's offer frame (its 375 frame overrides the row's "View event info"; owner, 24 Nov).
    ...(eventLink
      ? [{ icon: "info" as const, title: "Event info", lines: ["Line-up, door times and what to bring"], linkHtml: bare(eventLink, "View event page") }]
      : []),
    ...(host && hostLink
      ? [{ icon: "info" as const, title: `Hosted by ${host}`, lines: ["Questions about the event? Ask the organiser."], linkHtml: bare(hostLink, "Contact organiser") }]
      : []),
  ];
  const whereText = [venueName, address].filter(Boolean).join(", ");
  const calendarText = [
    calendar.google ? `Google: ${calendar.google}` : "",
    calendar.apple ? `Apple: ${calendar.apple}` : "",
    calendar.outlook ? `Outlook: ${calendar.outlook}` : "",
  ].filter(Boolean);
  const text = [
    `${when.date}${when.lines.length === 1 ? `, ${when.lines[0]}` : ""}`,
    ...(when.lines.length === 1 ? [] : when.lines),
    ...(calendarText.length ? [`Add to calendar — ${calendarText.join(" · ")}`] : []),
    ...(whereText ? [whereText] : []),
    ...(directions ? [`Get directions: ${directions}`] : []),
    ...(eventLink ? [`Event info (line-up, door times and what to bring): ${eventLink}`] : []),
    ...(host && hostLink ? [`Hosted by ${host}. Questions about the event? Ask the organiser: ${hostLink}`] : []),
  ];
  return { rows, text };
}

// --- The email ---

/**
 * How many tickets get a full poster ticket, each with its own QR (an inline image): Latte's 2-ticket frame gives
 * every ticket its own. An order with more gets a row for each of the rest (their codes and QR codes are on the
 * ticket page). Eight poster tickets (about 7KB of HTML each) and the rest of the email stay under
 * TICKET_EMAIL_HTML_BUDGET; a longer title or address can still push the last of them to a row.
 */
export const TICKET_EMAIL_MAX_FULL_TICKETS = 8;

/**
 * The line under several tickets (Latte's 2-ticket frame), for `live` tickets still the buyer's (2 or more; none
 * for fewer): each QR is one person's, and, only when another ticket can be sent now (ticketSendingOpen), they
 * needn't arrive together.
 */
export function otherTicketsNote(live: number, canSend: boolean): string {
  if (live < 2) return "";
  const show = live === 2 ? "both" : "them all";
  return `Each ticket has its own QR code, one scan per person. Show ${show} at the door${canSend ? `, or send ${live === 2 ? "your friend theirs" : "each friend theirs"} so you can arrive separately` : ""}.`;
}

/** After the note when the email shows more than one working QR. */
export const SCREENSHOT_NOTE = "Each QR gets one person in, once. Don’t post screenshots of your tickets.";

/**
 * Whether the email may offer to send `ticket` on now: sending is switched on (ticketTransfersEnabled), its kind
 * may be sent (TICKET_TRANSFER_RULES allowPaid / allowFree, by its line's price as the database's send does: no
 * line counts as paid), and it's before the cut-off (the event's start less cutoffBeforeStart; the same sum as
 * ticket-transfers.ts transfersCloseAt, done here to keep that module, which imports the outbox, out of this one).
 * The ticket page and the send itself still decide for themselves.
 */
export function ticketSendingOpen(
  order: Pick<OrderRecord, "lineItems">,
  ticket: Pick<IssuedTicket, "ticketTypeId">,
  event: Pick<EventRecord, "startsAt">,
  now: Date,
): boolean {
  if (!ticketTransfersEnabled()) return false;
  const price = (order.lineItems ?? []).find((l) => l.ticketTypeId === ticket.ticketTypeId)?.unitPriceCents ?? 1;
  if (!(price > 0 ? TICKET_TRANSFER_RULES.allowPaid : TICKET_TRANSFER_RULES.allowFree)) return false;
  const closes = Date.parse(event.startsAt) - windowSeconds(TICKET_TRANSFER_RULES.cutoffBeforeStart) * 1000;
  return Number.isFinite(closes) && now.getTime() < closes;
}

/** The link's words under several tickets (Latte's "Not arriving together? Send Sam their ticket →", without a name we don't have). */
export const SEND_TICKET_PROMPT = "Not arriving together?";
export const SEND_TICKET_LABEL = "Send a friend their ticket";

/** A sent ticket's second line (docs/architecture.md, "Ticket transfers"): its old QR code is refused at the door. */
export const SENT_TICKET_LINE = "This QR code no longer works";

/**
 * The sent email: one 600px-max column on the shared layout
 * (lib/server/email-kit.ts), with a plain-text alternative. `now` (when it's
 * built) dates the refund policy (ticketEmailRefundPolicy); `wallet` says
 * which wallets' passes are on, for the first ticket's wallet buttons
 * (ticketWalletLinks; none by default). `extras.buyerName`: the name the
 * buyer gave at checkout (orders.buyer_name), on each of their tickets (as the
 * ticket page shows it) and in the first one's label; none when absent.
 */
export function buildTicketEmail(
  order: OrderRecord,
  event: EventRecord,
  siteUrl: string,
  now: Date = new Date(),
  wallet: WalletAvailability = NO_WALLET,
  extras: { buyerName?: string | null } = {},
): EmailMessage {
  const link = ticketPageLink(siteUrl, order.orderId);
  const total = order.tickets.length;
  const one = total === 1;
  // /checkout/success lists every ticket code, so the button can say "tickets".
  const viewLabel = one ? "View your ticket" : "View your tickets";
  // Only a published event's details go out (the outbox passes the live event on every attempt and resend).
  const listed = event.status === "published";
  const zoneOfEvent: EventZone = event;
  const when = listed ? ticketEmailWhen(event.startsAt, event.endsAt, zoneOfEvent) : null;
  const venueName = listed ? (event.venueName?.trim() ?? "") : "";
  const address = listed ? ticketAddressLine(event) : "";
  const directions = listed ? ticketDirectionsLink(event) : null;
  const reference = orderReference(order.orderId);
  const free = order.totalCents === 0;
  // Support Sheltüh the buyer added (paid orders only): its own line above the total, which includes it.
  const support = !free && order.supportCents && order.supportCents > 0 ? order.supportCents : 0;
  const includes = support ? `incl. booking fees and ${SUPPORT_LABEL}` : "incl. booking fees";
  const refunds = ticketEmailRefundPolicy(order, event, now);
  // Only a published event is shared and linked: its public page exists.
  const eventLink = listed && event.slug ? eventPublicLink(siteUrl, event.slug) : null;
  const calendar = listed ? ticketCalendarLinks(event, siteUrl) : { google: null, apple: null, outlook: null };
  const share = when && eventLink ? [...tellAFriendLinks(event.title, when.date, eventLink), { label: "Share page", href: eventLink }] : null;
  const host = listed && event.organiserId ? subjectLine(event.organiserName ?? "") : "";
  const hostLink = host ? organiserPageLink(siteUrl, event.organiserId) : null;
  const typeName = (t: IssuedTicket) => (t.ticketTypeName ? ticketNameWithGroup(t.ticketTypeName, t.group) : "");
  const shortDate = listed ? formatEventDateShort(event.startsAt, zoneOf(event)) : "";
  const cardEvent = ticketCardEvent(event, siteUrl);
  const before = ticketBeforeYouGo(event);
  const { lines: summaryLines, bookingFeeCents } = ticketEmailSummaryLines(order);
  const orderDate = ticketOrderDate(order.createdAt, zoneOfEvent);
  const amount = (cents: number) => formatAudExact(cents);
  const yours = one ? "Here’s your ticket." : `Here are your ${total} tickets.`;
  const headline = free ? `You’re in. ${yours}` : `Hi, you’re in. ${yours}`;
  const eyebrow = `Order ${reference} · Confirmed`;
  const totalLabel = free ? "Total" : "Total paid";
  // Only when the lines are all-inclusive: the itemised summary shows the booking fee itself.
  const allIn = !free && bookingFeeCents === null;
  const includesNote = includes.replace(/^incl\./, "Incl.");
  const summaryNotes = [
    ...(free ? ["No payment was taken, so there’s no tax invoice for this order."] : []),
    ...(allIn ? [includesNote] : []),
    ...(refunds ? [`${refunds} ${TICKET_EMAIL_ACL_STATEMENT}`, ...(support ? [SUPPORT_REFUND_NOTE] : [])] : []),
  ];

  // Every ticket gets its own poster ticket and QR (Latte's 2-ticket frame), in the order's own numbering, up to
  // TICKET_EMAIL_MAX_FULL_TICKETS (and the size budget, below); the rest a row each. A ticket the buyer sent to
  // someone who accepted it (`sent`) never shows its code or QR: its ticket says who has it.
  const numberOf = (t: IssuedTicket) => t.ticketNumber ?? order.tickets.indexOf(t) + 1;
  const buyerName = subjectLine(extras.buyerName ?? "");
  /** The first ticket still the buyer's: its wallet buttons are the email's (the others' passes are on the ticket page). */
  const firstLive: IssuedTicket | undefined = order.tickets.find((t) => !t.sent);
  const firstIndex = firstLive ? numberOf(firstLive) - 1 : 0;
  const walletLinks = firstLive ? ticketWalletLinks(order, event, siteUrl, wallet, firstIndex) : [];
  // "Send a friend their ticket": the ticket page with `?send=n` opens Send for ticket n when it can be sent. Only
  // offered while sending is open (ticketSendingOpen).
  const live = order.tickets.filter((t) => !t.sent).length;
  const sendable = listed ? order.tickets.find((t) => !t.sent && t !== firstLive && ticketSendingOpen(order, t, event, now)) : undefined;
  const sendLink = sendable ? `${link}&send=${numberOf(sendable)}` : null;
  const sentName = (t: IssuedTicket) => subjectLine(t.sent?.holderName ?? "");
  /** The label above a ticket of several: "Ticket 1 of 2 · Alex Chen (you)", "Ticket 2 of 2 · Sam Lee" (sent to Sam). */
  const label = (t: IssuedTicket) => {
    const name = t.sent ? sentName(t) : t === firstLive && buyerName ? `${buyerName} (you)` : "";
    return `Ticket ${numberOf(t)} of ${total}${name ? ` · ${name}` : ""}`;
  };
  /** A ticket's who line, as its card prints it: the holder (the buyer, or whoever it was sent to) and its type. */
  const whoOf = (t: IssuedTicket) => [t.sent ? sentName(t) : buyerName, typeName(t)].filter(Boolean).join(" · ");
  /** An other ticket's row line: "{name} · {type}" and its seat (the row's short form, or the text's spoken one). */
  const otherLine = (t: IssuedTicket, spoken = false) =>
    [buyerName, typeName(t), t.seat ? (spoken ? speakSeatLine(t.seat) : formatSeatLine(t.seat)) : ""].filter(Boolean).join(" · ");
  /** A sent ticket's lines: who has it and since when, and that its QR is dead. */
  const sentCardLines = (t: IssuedTicket) => ({
    title: `Sent to ${t.sent?.holderName ?? ""} · accepted ${t.sent ? formatEventDateShort(t.sent.acceptedAt, zoneOf(event)) : ""}`,
    line: SENT_TICKET_LINE,
  });
  const sentText = (t: IssuedTicket) =>
    `sent to ${t.sent?.holderName ?? ""}, accepted ${t.sent ? formatEventDateShort(t.sent.acceptedAt, zoneOf(event)) : ""}. ${SENT_TICKET_LINE}`;
  const qrOf = (t: IssuedTicket) => (t.sent ? null : ticketQr(t.ticketCode, numberOf(t) - 1));
  const footerInput = { siteUrl, tone: "customer" as const, reason: free ? TICKET_EMAIL_FREE_REASON : TICKET_EMAIL_REASON };
  const note = otherTicketsNote(live, sendLink !== null);
  /**
   * The `full` tickets shown in full and the rest, both in the order's own order. Live tickets take the full places
   * before sent ones, so a resent order whose first tickets were all sent still shows the working QRs.
   */
  const split = (full: number): [IssuedTicket[], IssuedTicket[]] => {
    const chosen = new Set([...order.tickets.filter((t) => !t.sent), ...order.tickets.filter((t) => t.sent)].slice(0, full));
    return [order.tickets.filter((t) => chosen.has(t)), order.tickets.filter((t) => !chosen.has(t))];
  };
  /** How many working QR codes the email shows with `full` tickets in full. */
  const qrsShown = (full: number) => split(full)[0].filter((t) => qrOf(t) !== null).length;

  // --- Plain text ---
  const whereText = [venueName, address].filter(Boolean).join(", ");
  /** The plain text: each full ticket's code (its QR code is in the full email), then a line for each other ticket (no code). */
  const plainText = (full: number) => {
    const [shown, rest] = split(full);
    return [
      "SHELTÜH",
      "",
      eyebrow,
      headline.replaceAll("’", "'"),
      "",
      event.title,
      ...(cardEvent ? ticketCardEventText(cardEvent) : []),
      ...shown.flatMap((t) => {
        const who = whoOf(t);
        const qr = qrOf(t);
        return [
          "",
          t.sent
            ? `Ticket ${numberOf(t)} of ${total}${typeName(t) ? ` · ${typeName(t)}` : ""}: ${sentText(t)}`
            : `Ticket ${numberOf(t)} of ${total}${who ? ` · ${who}` : ""} — Entry code: ${t.ticketCode} (show this at the door${qr ? "; the QR code is in the full email" : ""})`,
          ...(t.seat ? [`Seat: ${speakSeatLine(t.seat)}`] : []),
          ...(t === firstLive ? walletLinks.map((l) => `${l.label}: ${l.href}`) : []),
        ];
      }),
      ...(rest.length
        ? [
            "",
            ...rest.map((t) =>
              t.sent
                ? `Ticket ${numberOf(t)} of ${total}${typeName(t) ? ` · ${typeName(t)}` : ""}: ${sentText(t)}`
                : `Ticket ${numberOf(t)} of ${total}${otherLine(t, true) ? ` · ${otherLine(t, true)}` : ""} — View: ${link}`,
            ),
          ]
        : []),
      ...(note
        ? ["", ...(sendLink ? [`${SEND_TICKET_PROMPT} ${SEND_TICKET_LABEL}: ${sendLink}`] : []), note, ...(qrsShown(full) > 1 ? [SCREENSHOT_NOTE] : [])]
        : []),
      ...(walletLinks.some((l) => l.provider === "apple") ? ["", appleWalletDeviceNote("email", 1)] : []),
      "",
      `${viewLabel}: ${link}`,
      `Manage order: ${link}`,
      "(Button not working? Use the links above.)",
      "",
      ...(when
        ? [
            `${when.date}${when.lines.length === 1 ? `, ${when.lines[0]}` : ""}`,
            ...(when.lines.length === 1 ? [] : when.lines),
            ...(calendar.google || calendar.apple || calendar.outlook
              ? [
                  `Add to calendar — ${[
                    calendar.google ? `Google: ${calendar.google}` : "",
                    calendar.apple ? `Apple: ${calendar.apple}` : "",
                    calendar.outlook ? `Outlook: ${calendar.outlook}` : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}`,
                ]
              : []),
            ...(whereText ? [whereText] : []),
            ...(directions ? [`Get directions: ${directions}`] : []),
            ...(eventLink ? [`Event info (line-up, door times and what to bring): ${eventLink}`] : []),
            ...(host && hostLink ? [`Hosted by ${host}. Questions about the event? Ask the organiser: ${hostLink}`] : []),
          ]
        : [EVENT_UNLISTED_TEXT]),
      ...before.text,
      "",
      "ORDER SUMMARY",
      `Order reference: ${reference}`,
      ...(orderDate ? [`Order date: ${orderDate}`] : []),
      ...summaryLines.map((l) => (l.cents === null ? l.label : `${l.label}: ${amount(l.cents)}`)),
      ...(bookingFeeCents !== null ? [`Booking fee: ${amount(bookingFeeCents)}`] : []),
      ...(support ? [`${SUPPORT_LABEL}: ${amount(support)}`] : []),
      `${totalLabel}: ${amount(order.totalCents)}${allIn ? ` (${includes})` : ""}`,
      ...summaryNotes.filter((n) => !allIn || n !== includesNote),
      ...(when && eventLink && share
        ? ["", "GOING WITH FRIENDS?", inviteText(event.title, when.date, eventLink), share.map((l) => `${l.label}: ${l.href}`).join(" · ")]
        : []),
      "",
      kitHelpText("customer"),
      "",
      kitFooterText(footerInput),
    ].join("\n");
  };

  // --- HTML ---

  const card = (t: IssuedTicket) => {
    const who = t.sent ? sentName(t) : buyerName;
    return ticketCard({
      siteUrl,
      title: event.title,
      event: cardEvent,
      // A sent ticket's code is dead and never shown (state "sent" prints none).
      code: t.sent ? "" : t.ticketCode,
      ...(who ? { holderName: who } : {}),
      typeName: typeName(t),
      ...(t.seat ? { seat: t.seat } : {}),
      qr: qrOf(t),
      ...(t.sent ? { state: "sent" as const, sentLines: sentCardLines(t) } : {}),
    });
  };

  /** A full ticket; with several, its label above it. */
  const fullTicket = (t: IssuedTicket) =>
    one ? card(t) : kitStack([p(escapeHtml(label(t)), type("mono", 12, 16, 400, C.muted, "letter-spacing:0.02em;overflow-wrap:break-word")), card(t)], 8);

  /**
   * The tickets past the full ones: a cream row each, "TICKET n of N", the buyer's name and the ticket type, and
   * View (the ticket page: it has no per-ticket address). No code: the page holds them. `rows`: how many get a
   * row (the size budget, below); the rest are one line pointing at the ticket page.
   */
  const otherRows = (rest: IssuedTicket[], rows: number) => {
    if (rest.length === 0) return "";
    const row = (t: IssuedTicket) =>
      `<table ${FULL} bgcolor="${KIT.cream}" style="background-color:${KIT.cream};border-radius:8px;border-collapse:separate"><tr>` +
      `<td valign="middle" style="padding:16px 12px 16px 24px">` +
      p(`TICKET ${numberOf(t)} of ${total}`, type("mono", 12, 16, 500, C.muted, "letter-spacing:0.72px")) +
      (t.sent
        ? p(escapeHtml(sentCardLines(t).title), type("sans", 16, 24, 600, C.ink, "padding-top:4px;overflow-wrap:break-word;word-wrap:break-word")) +
          p(escapeHtml(sentCardLines(t).line), type("sans", 14, 20, 400, C.muted))
        : otherLine(t)
          ? p(escapeHtml(otherLine(t)), type("sans", 16, 24, 600, C.ink, "padding-top:4px;overflow-wrap:break-word;word-wrap:break-word"))
          : "") +
      `</td>` +
      (t.sent
        ? ""
        : `<td align="right" valign="middle" style="padding:16px 24px 16px 0;white-space:nowrap">` +
          p(anchor(link, "View", "", ` aria-label="View ticket ${numberOf(t)} of ${total}"`), type("sans", 15, 22, 600, C.ink)) +
          `</td>`) +
      `</tr></table>`;
    const shown = rest.slice(0, rows);
    const remaining = rest.slice(rows);
    const left = remaining.length;
    const from = left > 0 ? numberOf(remaining[0]) : 0;
    // "Tickets 9–12" only when the rest run on to the last ticket (live tickets shown first can leave gaps).
    const run = remaining.every((t, i) => numberOf(t) === from + i) && from + left - 1 === total;
    return kitStack(
      [
        kitStack(shown.map(row), 8),
        left > 0
          ? p(
              !run
                ? `Your other tickets are on ${anchor(link, "your ticket page")}.`
                : from === total
                  ? `Ticket ${total} is on ${anchor(link, "your ticket page")}.`
                  : `Tickets ${from}&ndash;${total} are on ${anchor(link, "your ticket page")}.`,
              type("sans", 15, 22, 400, C.muted),
            )
          : "",
      ].filter(Boolean),
      16,
    );
  };

  /**
   * Under several live tickets (Latte's 2-ticket frame): "Not arriving together? Send a friend their ticket →" and
   * the note, then, with more than one working QR shown, SCREENSHOT_NOTE.
   */
  const severalNote = (full: number) =>
    note
      ? kitStack(
          [
            sendLink ? p(`${escapeHtml(SEND_TICKET_PROMPT)} ${anchor(sendLink, `${escapeHtml(SEND_TICKET_LABEL)}&nbsp;&#8594;`)}`, type("sans", 15, 22, 500, C.ink)) : "",
            kitStack([p(escapeHtml(note), type("sans", 15, 22, 400, C.muted)), qrsShown(full) > 1 ? p(escapeHtml(SCREENSHOT_NOTE), type("sans", 15, 22, 400, C.muted)) : ""], 8),
          ],
          16,
        )
      : "";

  const calendarLinks = [
    calendar.google ? bare(calendar.google, "Google", ` title="Add to Google Calendar"`) : "",
    calendar.apple ? bare(calendar.apple, "Apple", ` title="Add to Apple Calendar"`) : "",
    calendar.outlook ? bare(calendar.outlook, "Outlook", ` title="Add to Outlook Calendar"`) : "",
  ].filter(Boolean);
  const detailRows: KitDetailRow[] = when
    ? [
        {
          icon: "calendar",
          title: when.date,
          lines: when.lines,
          mono: true,
          ...(calendarLinks.length ? { linkHtml: `Add to calendar: ${calendarLinks.join(" &middot; ")}` } : {}),
        },
        ...(venueName || address
          ? [
              {
                icon: "pin" as const,
                title: venueName || address,
                lines: venueName && address ? [address] : [],
                mono: true,
                ...(directions ? { linkHtml: bare(directions, "Get directions&nbsp;&#8599;") } : {}),
              },
            ]
          : []),
        ...(eventLink
          ? [{ icon: "info" as const, title: "Event info", lines: ["Line-up, door times and what to bring"], linkHtml: bare(eventLink, // Figma's 375 frame says "View event page" (769:12139), its desktop "View event info".
              `<span class="kna">View event info</span><!--[if !mso]><!--><span style="display:none;max-height:0;overflow:hidden" class="kpl">View event page</span><!--<![endif]-->`) }]
          : []),
        ...(host && hostLink
          ? [
              {
                icon: "info" as const,
                title: `Hosted by ${host}`,
                lines: ["Questions about the event? Ask the organiser."],
                linkHtml: bare(hostLink, "Contact organiser"),
              },
            ]
          : []),
      ]
    : [];
  const details = when
    ? kitDetails(siteUrl, detailRows)
    : p(
        `This event is no longer listed. Contact ${anchor(`mailto:${SUPPORT_EMAIL}`, escapeHtml(SUPPORT_EMAIL))} if you have questions.`,
        type("sans", 16, 24, 400, C.ink),
      );

  const summary = kitSummary({
    title: "Order summary",
    rows: [
      { label: "Order reference", value: reference, mono: true },
      ...(orderDate ? [{ label: "Order date", value: orderDate, mono: true }] : []),
      ...summaryLines.map((l) => ({ label: l.label, value: l.cents === null ? "" : amount(l.cents), mono: true })),
      ...(bookingFeeCents !== null ? [{ label: "Booking fee", value: amount(bookingFeeCents), mono: true }] : []),
      ...(support ? [{ label: SUPPORT_LABEL, value: amount(support), mono: true }] : []),
    ],
    total: { label: totalLabel, value: amount(order.totalCents) },
    notes: summaryNotes,
  });

  const preheader = [free ? "Free entry" : "", shortDate, venueName, `Order ${reference}`].filter(Boolean).join(" · ");

  /** The whole page with the first `full` tickets in full and a row for the next `rows` (the rest one line). */
  const render = (full: number, rows: number) => {
    const body = kitStack([
      kitHeader(),
      kitIntro(eyebrow, headline),
      kitStack([kitStack(split(full)[0].map(fullTicket), 32), otherRows(split(full)[1], rows), severalNote(full)], 24),
      // As the frames place them: under the tickets. The first ticket's only.
      firstLive ? walletButtons(siteUrl, walletLinks, firstIndex, total, true) : "",
      kitButtons(siteUrl, [
        // No arrow on a phone (769:12139).
        { label: viewLabel, href: link, kind: "primary", phoneArrow: false },
        { label: "Manage order", href: link, kind: "secondary" },
      ]),
      details,
      before.html,
      summary,
      share ? kitTellAFriend(share) : "",
      kitHelp("customer"),
      kitFooter(footerInput),
    ]);
    return kitPage({ title: `You're in: ${event.title}`, preheader, siteUrl, body, tone: "customer", phoneCss: ticketPhoneRules(event.title) });
  };

  // Every ticket in full up to the cap, a row for each of the rest; past the size budget, fewer rows (the rest one
  // line), and only if that isn't enough, fewer full tickets.
  const fits = (html: string) => Buffer.byteLength(html) <= TICKET_EMAIL_HTML_BUDGET;
  /** The largest n in [low, high] for which ok(n) holds (ok(low) assumed). */
  const most = (low: number, high: number, ok: (n: number) => boolean) => {
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (ok(mid)) low = mid;
      else high = mid - 1;
    }
    return low;
  };
  let full = Math.min(total, TICKET_EMAIL_MAX_FULL_TICKETS);
  let rows = total - full;
  let html = render(full, rows);
  if (!fits(html)) {
    // Fewer full tickets first only if even no rows don't fit; then as many rows as the space left takes.
    if (!fits(render(full, 0))) full = most(Math.min(1, full), full - 1, (n) => fits(render(n, 0)));
    rows = most(0, total - full, (n) => fits(render(full, n)));
    html = render(full, rows);
  }

  const inlineImages = [ticketWordmarkImage(), ...split(full)[0].flatMap((t) => {
    const qr = qrOf(t);
    return qr ? qrImage(qr) : [];
  })];
  return {
    to: order.buyerEmail ?? "",
    subject: subjectLine(free ? `You’re in: ${event.title}` : one ? `Your ticket to ${event.title}` : `Your ${total} tickets to ${event.title}`),
    text: plainText(full),
    html,
    inlineImages,
  };
}
