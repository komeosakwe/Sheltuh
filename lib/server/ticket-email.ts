import { eventPublicLink, inviteText, tellAFriendLinks } from "./share-email";
import { googleCalendarUrl, outlookCalendarUrl, type CalendarEvent } from "@/lib/calendar";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { eventCalendarPath, organiserPageLink } from "@/lib/event-url";
import { calculateOrderSummary } from "@/lib/fees";
import { BEFORE_YOU_GO_TITLE } from "@/lib/before-you-go";
import { eventSpansDays, formatAudExact, formatDayMonth, formatEventDateShort, formatEventTime, zoneSuffix } from "@/lib/format";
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
  KIT_CAPS,
  KIT_TELL_A_FRIEND,
  kitCopy,
  type KitDetailRow,
  kitDots,
  kitEventSummary,
  kitEventSummaryText,
  kitFooter,
  kitFooterText,
  kitHelpText,
  kitIntro,
  kitIntroText,
  kitMono,
  kitNotice,
  kitP,
  kitPage,
  kitRowLine,
  kitRows,
  kitSans,
  kitStack,
  kitTellAFriend,
  kitText,
} from "./email-kit";
import { EMAIL_DISPLAY } from "./email-display";
import {
  TICKET_EMAIL_ASSETS,
  TICKET_EMAIL_WALLET_BADGES,
  ticketAssetUrl,
  ticketWordmarkImage,
} from "./email-ticket-layout";
import { orderReference } from "./order-reference";
import { POSTER_QR_SHOWN, ticketPosterQrPng } from "./qr-image";
import type { EventRecord, IssuedTicket, OrderRecord, TicketSeat, WalletAvailability } from "./types";

/**
 * The buyer's tickets email, sent once an order is paid (free orders
 * included), to the owner's Dec 2026 design "Ticket confirmed"
 * (docs/design/ticket-email.md), on the shared layout (./email-kit.ts).
 *
 * Exactly the design (owner, 24 Dec 2026), body text in Regular: "Order
 * {reference} · Confirmed", the headline SEE Ü THERE., "Your tickets are
 * confirmed.", the ticket (ticketCard), the wallet buttons when the wallets
 * are on (ticketWalletLinks) with Apple's device note, "tell a friend to tell
 * a friend.", "Need help?" and the footer.
 *
 * What it doesn't show is a tap away, with nothing drawn for it: the order line
 * links to the order's page (/checkout/success, where "Manage order" went), and
 * the photo and the event's name to the ticket page ("View your ticket"; the
 * same address). And the plain-text part has all of it: those links, when and
 * where with the calendar links and directions, the host, last entry and the
 * event's line on the ticket, "Before you go", the order summary (each line,
 * the booking fee, Support Sheltüh, the total), the refund policy with the
 * Australian Consumer Law sentence, and the share links.
 *
 * Cases the design doesn't draw get only what they can't do without: several
 * tickets a card each up to TICKET_EMAIL_MAX_FULL_TICKETS and a row for each of
 * the rest, and which ticket the wallet buttons add; a seat its field; a ticket
 * sent on who has it, in place of its QR; an event no longer listed
 * EVENT_UNLISTED_TEXT.
 *
 * Everything essential (event, when, where, each code and seat) is real text,
 * so it reads the same with images blocked; every image has alt text (`alt=""`
 * on the decorative ones).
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
 * buyer: the headline and the dots (public/email/headline/), and the
 * event's own image from the public, versioned `/api/events/{id}/image?v=…`
 * route (published events only, https sites only).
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
  /** Shown size in CSS pixels, its white margin included (the same on a phone). */
  width: number;
  height: number;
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
    ...POSTER_QR_SHOWN,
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

// --- HTML pieces ---

const TABLE = `role="presentation" cellpadding="0" cellspacing="0" border="0"`;
const FULL = `${TABLE} width="100%"`;
/** An underlined link. `label` is trusted markup; `extra`: more attributes. */
const anchor = (href: string, label: string, extra = "") => `<a href="${escapeHtml(href)}"${extra} style="color:${KIT.black};text-decoration:underline">${label}</a>`;

/**
 * The order summary's consumer-guarantee line, word for word as Figma's (769:12126): the same right as
 * REFUND_ACL_STATEMENT (lib/refund-policy.ts, the site's wording), after the event's own refund terms.
 */
export const TICKET_EMAIL_ACL_STATEMENT =
  "You can still get a refund if the event is cancelled or significantly changed, as the Australian Consumer Law requires.";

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
  /** "Interconnect Studio, 16 Catherine St, Coburg North" (lib/ticket-venue.ts ticketLine), or "": the plain text's line. */
  address: string;
  /** "Interconnect Studio · Coburg North" (emailVenueLine), or "": the line under the ticket's title. */
  venueLine: string;
  /** The event's own line on the ticket (EventRecord.ticketNote), or null. */
  ticketNote: string | null;
}

export interface CardInput {
  siteUrl: string;
  title: string;
  /** Null when the event isn't listed: no image, date line, address or ticket note. */
  event: CardEvent | null;
  code: string;
  /** The ticket's own page: the photo and the title link to it, looking the same. */
  href?: string;
  typeName: string;
  seat?: TicketSeat;
  qr: TicketQr | null;
  /** Which of the order's tickets this is, for the foot ("ticket 1 of 2"); left out for a ticket sent by a friend. */
  position?: { number: number; count: number };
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

/** The ticket's width: the 520px column (the full column on a phone). */
export const TICKET_POSTER_WIDTH = 520;
const CARD_SIDE = 20;
/** Inside the ticket's 1.5px edges and 20px sides (the design's 478px photo). */
const CARD_CONTENT_WIDTH = TICKET_POSTER_WIDTH - (CARD_SIDE + 1.5) * 2;
/** The narrowest the title gets: a 320px phone's column (272) less the ticket's edges and sides. */
const CARD_PHONE_CONTENT_WIDTH = 229;
const TITLE_SIZE = 28;

/**
 * The ticket title's size, desktop and phone: Instrument Sans Bold 28 capitals, smaller only when its longest word
 * wouldn't fit (an average bold capital is about 0.7em).
 */
export function ticketTitleSizes(title: string): { desktop: number; phone: number } {
  const longestWord = Math.max(4, ...title.split(/\s+/).map((word) => [...word].length));
  const fit = (width: number) => Math.max(14, Math.min(TITLE_SIZE, Math.floor(width / (longestWord * 0.7))));
  return { desktop: fit(CARD_CONTENT_WIDTH), phone: fit(CARD_PHONE_CONTENT_WIDTH) };
}

/** The ticket's phone rule: the title's phone size (every card in an email has the same title). */
export function ticketPhoneRules(title: string): string {
  return `.tt{font-size:${ticketTitleSizes(title).phone}px!important}`;
}

interface TicketField {
  label: string;
  /** Plain text. */
  value: string;
  /** Columns of the three it takes. */
  span: 1 | 3;
}

/** The ticket's fields on the design's three columns (Date, Time, Ticket): a mono label over the value (Bold 17). A field without a value is left out. */
function ticketFields(fields: ReadonlyArray<TicketField>): string {
  const rows: TicketField[][] = [];
  let used = 3;
  for (const f of fields) {
    if (f.value === "") continue;
    if (used + f.span > 3) {
      rows.push([]);
      used = 0;
    }
    rows[rows.length - 1].push(f);
    used += f.span;
  }
  const cell = (f: TicketField, first: boolean) =>
    `<td${f.span > 1 ? ` colspan="${f.span}"` : ""} valign="top" style="padding:${first ? 0 : 16}px 6px 0 0">` +
    `<div style="${kitMono(11, 1.55, KIT.muted, KIT_CAPS(".14em"))};padding-bottom:4px">${escapeHtml(f.label)}</div>` +
    `<div style="${kitSans(17, 1.55)}">${escapeHtml(f.value)}</div></td>`;
  const rest = (row: TicketField[]) => {
    const left = 3 - row.reduce((sum, f) => sum + f.span, 0);
    return left > 0 ? `<td colspan="${left}" style="font-size:0;line-height:0">&nbsp;</td>` : "";
  };
  return (
    `<table ${FULL} style="table-layout:fixed"><colgroup><col width="33.33%"><col width="33.33%"><col width="33.34%"></colgroup>` +
    rows.map((row, i) => `<tr>${row.map((f) => cell(f, i === 0)).join("")}${rest(row)}</tr>`).join("") +
    `</table>`
  );
}

/**
 * One ticket, as the owner's design draws it: a white card with a 1.5px black edge, radius 28; the two dots and
 * "Admit one · Sheltüh"; the event's photo (232 tall, radius 18); the title in capitals over the venue; a dashed
 * perforation; Date, Time and Ticket, and a seated ticket's seat under them; the QR on its own white square, its
 * code, and "Show this at the door · ticket 1 of 1". A last entry goes under the fields and the event's line on the
 * ticket under the venue when `event` has them: the ticket a friend received shows both; the tickets email, exactly
 * as designed, leaves them to its plain text.
 *
 * The QR is 176px of code, and the gaps the design leaves round it are the image's own white
 * (lib/server/qr-image.ts), so its rows here add no padding. A ticket offer (`locked`) shows the faded placeholder and its caption instead,
 * never a code; a ticket sent on (`sent`) shows `sentLines`, the photo washed out, and doesn't say "Admit one".
 *
 * Email-safe: tables, `bgcolor` beside the background, inline styles, font fallbacks. Outlook for Windows squares
 * the corners. Where `object-fit` isn't known to work the photo keeps its own shape, cut at 232 (KIT_CROP_CSS).
 */
export function ticketCard(card: CardInput): string {
  const { siteUrl, event, qr } = card;
  const state = card.state ?? "live";
  const row = (top: number, html: string, { bottom = 0, side = CARD_SIDE, centre = false } = {}) =>
    `<tr><td${centre ? ' align="center"' : ""} style="padding:${top}px ${side}px ${bottom}px ${side}px">${html}</td></tr>`;
  const line = (html: string, style: string) => kitP(html, `${style};text-align:center`);
  const rows: string[] = [
    row(
      16,
      `<table ${FULL}><tr><td valign="middle">${kitDots(26)}</td><td align="right" valign="middle" style="${kitMono(11, 1.55, KIT.muted, KIT_CAPS(".14em"))}">${state === "sent" ? "" : "Admit one &middot; "}Sheltüh</td></tr></table>`,
      { bottom: 16 },
    ),
  ];
  /** The ticket page behind the photo and the title (only words and pictures already there). */
  const linked = (html: string, style = "") =>
    card.href ? `<a href="${escapeHtml(card.href)}" style="color:${KIT.black};text-decoration:none${style}">${html}</a>` : html;
  if (event?.imageUrl) {
    rows.push(
      row(
        0,
        `<div style="max-height:232px;overflow:hidden;border-radius:18px">${linked(`<img class="kpo" src="${escapeHtml(event.imageUrl)}" width="478" alt="${escapeHtml(`Event image for ${card.title}`)}" style="display:block;border:0;width:100%;max-width:478px;height:auto;border-radius:18px;${event.imageFocus ? `object-position:${event.imageFocus};` : ""}${state === "sent" ? "opacity:0.5;" : ""}${kitSans(14, 1.55, KIT.muted)}">`, ";display:block")}</div>`,
      ),
    );
  }
  rows.push(
    row(
      event?.imageUrl ? 22 : 6,
      `<h2 class="tt" style="margin:0;${kitSans(ticketTitleSizes(card.title).desktop, 1.06, KIT.black, "letter-spacing:-.02em;text-transform:uppercase")};overflow-wrap:anywhere">${linked(escapeHtml(card.title))}</h2>`,
    ),
  );
  if (event?.venueLine) rows.push(row(10, kitP(escapeHtml(event.venueLine), kitMono(12, 1.55, KIT.muted, KIT_CAPS(".12em")))));
  if (event?.ticketNote) rows.push(row(10, kitP(escapeHtml(event.ticketNote), kitCopy(15, 1.55))));
  rows.push(row(26, `<div style="border-top:1.5px dashed ${KIT.black};height:0;font-size:0;line-height:0">&nbsp;</div>`, { side: 0 }));

  rows.push(
    row(
      22,
      ticketFields([
        { label: "Date", value: event?.date ?? "", span: 1 },
        { label: "Time", value: event?.time ?? "", span: 1 },
        { label: "Ticket", value: card.typeName, span: 1 },
        { label: "Last entry", value: event?.lastEntry ?? "", span: 3 },
        { label: "Seat", value: card.seat ? formatSeatLine(card.seat) : "", span: 3 },
      ]),
    ),
  );

  const foot = card.position ? `Show this at the door &middot; ticket ${card.position.number} of ${card.position.count}` : "Show this at the door";
  if (state === "locked") {
    rows.push(
      row(
        24,
        `<img src="${escapeHtml(ticketAssetUrl(siteUrl, TICKET_EMAIL_ASSETS.qrLockedLock))}" width="160" height="160" alt="" style="display:block;border:0;width:160px;height:160px;margin:0 auto">`,
        { centre: true, bottom: card.lockedCaption ? 0 : 28 },
      ),
    );
    if (card.lockedCaption) rows.push(row(12, line(escapeHtml(card.lockedCaption), kitCopy(14, 1.55, KIT.muted)), { centre: true, bottom: 28 }));
  } else if (state === "sent") {
    const lines = card.sentLines;
    rows.push(
      row(24, lines ? line(escapeHtml(lines.title), kitSans(17, 1.4)) + line(escapeHtml(lines.line), `${kitCopy(14, 1.55, KIT.muted)};padding-top:4px`) : "&nbsp;", {
        centre: true,
        bottom: 28,
      }),
    );
  } else {
    if (qr) {
      rows.push(
        row(
          0,
          `<img src="cid:${escapeHtml(qr.cid)}" width="${qr.width}" height="${qr.height}" alt="${escapeHtml(qr.alt)}" style="display:block;margin:0 auto;border:0;width:${qr.width}px;max-width:100%;height:auto;image-rendering:pixelated;-ms-interpolation-mode:nearest-neighbor;background-color:${KIT.white};${kitSans(13, 1.4)}">`,
          { centre: true, side: 0 },
        ),
      );
    }
    rows.push(row(qr ? 0 : 24, line(escapeHtml(card.code), kitMono(19, 1, KIT.black, "letter-spacing:.22em")), { centre: true }));
    rows.push(row(17, line(foot, kitCopy(14, 1.55, KIT.muted)), { centre: true, bottom: 28 }));
  }
  return (
    `<table ${FULL} bgcolor="${KIT.white}" class="ticket" style="width:100%;max-width:${TICKET_POSTER_WIDTH}px;background-color:${KIT.white};border:1.5px solid ${KIT.black};border-radius:28px;border-collapse:separate">\n` +
    rows.join("\n") +
    `\n</table>`
  );
}

/** The caption over the wallet buttons of an order with several tickets: "Adds ticket 1 of 2". */
export function walletCaption(index: number, total: number): string {
  return `Adds ticket ${index + 1} of ${total}`;
}

/**
 * A ticket's wallet buttons, under the tickets, where the owner's design has them: the vendors' official badges,
 * unaltered (TICKET_EMAIL_WALLET_BADGES, hosted PNGs of their SVGs; the owner's call, 24 Dec 2026, in place of the
 * design's text buttons), Apple's then Google's. Both drawn 48 tall (46 on a phone: WALLET_PHONE_RULES), each at its own
 * proportions, level with the ticket's left edge and 12px apart, which covers the clear space Apple asks for (a tenth
 * of the height); where the pair doesn't fit, Google's goes under Apple's. The alt text is the vendor's wording, in
 * black with images off. Their links are ticketWalletLinks'. With Apple's on, Apple's note follows, 16px under: how
 * to add the pass from a device without Wallet. With several tickets a caption over them says which ticket they add
 * (walletCaption).
 */
function walletButtons(siteUrl: string, links: WalletLink[], index: number, total: number): string {
  if (links.length === 0) return "";
  const pair = links.length > 1;
  // 8px beside Apple's, whose image has 4px of its own empty on the right.
  const badge = (l: WalletLink, i: number) => {
    const { x2, x3, width, height } = TICKET_EMAIL_WALLET_BADGES[l.provider];
    const name = escapeHtml(`${l.label}: ticket ${index + 1} of ${total}`);
    const space = `padding:0 ${pair && i === 0 ? "8px" : "0"} ${pair ? "12px" : "0"} 0`;
    return (
      `<!--[if mso]><td style="${space}"><![endif]-->` +
      `<a href="${escapeHtml(l.href)}"${total > 1 ? ` aria-label="${name}" title="${name}"` : ""} style="display:inline-block;vertical-align:top;${space};color:${KIT.black};text-decoration:none">` +
      `<img class="wb-${l.provider}" src="${escapeHtml(ticketAssetUrl(siteUrl, x2))}" srcset="${escapeHtml(ticketAssetUrl(siteUrl, x3))} 3x" width="${width}" height="${height}" alt="${escapeHtml(l.label)}" style="display:block;border:0;width:${width}px;height:${height}px;${kitSans(14, 1.4)}"></a>` +
      `<!--[if mso]></td><![endif]-->`
    );
  };
  const caption = total > 1 ? walletNote(escapeHtml(walletCaption(index, total))) : "";
  const note = links.some((l) => l.provider === "apple") ? walletNote(escapeHtml(appleWalletDeviceNote("email", 1))) : "";
  return kitStack([
    { before: 0, html: caption },
    { before: 12, html: `<div style="font-size:0;line-height:0"><!--[if mso]><table ${TABLE}><tr><![endif]-->${links.map(badge).join("")}<!--[if mso]></tr></table><![endif]--></div>` },
    // A pair has 12px under it already.
    { before: pair ? 4 : 16, html: note },
  ]);
}

/** On a phone the badges are drawn 46 tall, so the pair fits beside each other from 375 wide. */
const WALLET_PHONE_RULES = ".wb-apple{width:auto!important;height:47px!important}\n.wb-google{width:auto!important;height:46px!important}";

/** The lines round the wallet buttons: 14.5, grey. `html` is trusted markup. */
const walletNote = (html: string) => kitP(html, kitCopy(14.5, 1.55, KIT.muted));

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
  // Outside Melbourne's clock the line says whose time it is ("8–11:30 pm Perth time"), as the event page does.
  return `${formatEventDateShort(event.startsAt, zoneOf(event))} · ${formatStubTime(event.startsAt, event.endsAt, event)}${zoneSuffix(event.timeZone, event.state, event.startsAt)}`;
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
 * The event card (kitEventSummary): the photo (on an https site), "Sat 14 Nov · 5–9 pm" (or `dateLine`), the title
 * and "Interconnect Studio · Coburg North" (or `venueLine`), with an optional "View event" link and deadline line.
 * Organiser-supplied text is cleaned with subjectLine.
 */
export function emailSummaryCard(
  event: EventRecord,
  siteUrl: string,
  options: { dateLine?: string; venueLine?: string; viewLink?: { label: string; href: string }; deadline?: string; noImage?: boolean; heading?: boolean } = {},
): { html: string; text: string[] } {
  const card = {
    siteUrl,
    title: subjectLine(event.title),
    dateLine: options.dateLine ?? emailDateLine(event),
    venueLine: options.venueLine ?? emailVenueLine(event),
    imageUrl: options.noImage ? null : eventImageEmailUrl(siteUrl, event.imageUrl),
    imageFocus: eventImageFocus(event),
    ...(options.viewLink ? { viewLink: options.viewLink } : {}),
    ...(options.deadline ? { deadline: options.deadline } : {}),
    ...(options.heading ? { heading: true } : {}),
  };
  return { html: kitEventSummary(card), text: kitEventSummaryText(card) };
}

/** The photo's subject as CSS `object-position` ("40% 25%"), or null. */
export function eventImageFocus(event: Pick<EventRecord, "imageFocus">): string | null {
  const focus = event.imageFocus;
  return focus && Number.isFinite(focus.x) && Number.isFinite(focus.y) ? `${Number(focus.x)}% ${Number(focus.y)}%` : null;
}

/**
 * What a ticket card shows about its event (CardEvent), or null when the
 * event isn't published (then only the title, type and code). Shared by the
 * ticket email and the ticket transfer emails (./ticket-transfer-email.ts).
 */
export function ticketCardEvent(event: EventRecord, siteUrl: string): CardEvent | null {
  if (event.status !== "published") return null;
  const where: EventZone = event;
  // The ticket's line ends at the suburb; the state is in the Where row.
  const venue = ticketVenue({
    unlisted: false,
    event: { venueName: event.venueName ?? "", venueAddress: event.venueAddress ?? "", suburb: event.suburb ?? "", ...(event.state ? { state: event.state } : {}) },
  });
  const note = event.ticketNote?.trim() ?? "";
  return {
    title: event.title,
    imageUrl: eventImageEmailUrl(siteUrl, event.imageUrl),
    imageFocus: eventImageFocus(event),
    date: formatEventDateShort(event.startsAt, zoneOf(event)),
    time: `${formatStubTime(event.startsAt, event.endsAt, where)}${zoneSuffix(event.timeZone, event.state, event.startsAt)}`,
    lastEntry: event.lastEntryAt ? ticketLastEntry(event.lastEntryAt, event.startsAt, event.endsAt, zoneOf(event)) : null,
    address: (venue?.ticketLine ?? "").replace(/,? (?:NSW|VIC|QLD|SA|WA|TAS|NT|ACT|OT)$/, ""),
    venueLine: emailVenueLine(event),
    ticketNote: note || null,
  };
}

/** A card's event lines as plain text: "Sat 14 Nov · 5–9 pm · Last entry 8 pm", the address, the ticket's line. */
export function ticketCardEventText(cardEvent: CardEvent): string[] {
  const when = [cardEvent.date, cardEvent.time, cardEvent.lastEntry ? `Last entry ${cardEvent.lastEntry}` : ""].filter(Boolean).join(" · ");
  return [when, cardEvent.address, cardEvent.ticketNote ?? ""].filter(Boolean);
}

/**
 * "Before you go", under the details, when the organiser wrote one and the event is listed: a line each, the value
 * alone ("Doors open 5:00 pm · last entry 8:00 pm."). The plain text keeps each row's label.
 * Shared by the ticket email, the transfer emails and the free-ticket confirmation.
 */
export function ticketBeforeYouGo(event: EventRecord, extraLines: ReadonlyArray<string> = []): { html: string; text: string[] } {
  const items = event.status === "published" ? (event.beforeYouGo ?? []) : [];
  if (items.length === 0 && extraLines.length === 0) return { html: "", text: [] };
  return {
    html: kitNotice(BEFORE_YOU_GO_TITLE, [
      ...items.map((i) => escapeHtml(i.value)),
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
  const hostLink = host ? organiserPageLink(siteUrl, event.organiserId, event.organiserSlug) : null;
  const calendarLinks = [
    calendar.google ? anchor(calendar.google, "Google", ` title="Add to Google Calendar"`) : "",
    calendar.apple ? anchor(calendar.apple, "Apple", ` title="Add to Apple Calendar"`) : "",
    calendar.outlook ? anchor(calendar.outlook, "Outlook", ` title="Add to Outlook Calendar"`) : "",
  ].filter(Boolean);
  const rows: KitDetailRow[] = [
    {
      icon: "calendar",
      title: when.date,
      lines: when.lines,
      ...(calendarLinks.length ? { linkHtml: `Add to calendar: ${calendarLinks.join(" &middot; ")}` } : {}),
    },
    ...(venueName || address
      ? [
          {
            icon: "pin" as const,
            title: venueName || address,
            lines: venueName && address ? [address] : [],
                  ...(directions ? { linkHtml: anchor(directions, "Get directions&nbsp;&#8599;") } : {}),
          },
        ]
      : []),
    ...(eventLink
      ? [{ icon: "info" as const, title: "Event info", lines: ["Line-up, door times and what to bring"], linkHtml: anchor(eventLink, "View event page") }]
      : []),
    ...(host && hostLink
      ? [{ icon: "info" as const, title: `Hosted by ${host}`, lines: ["Questions about the event? Ask the host."], linkHtml: anchor(hostLink, "Contact host") }]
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
    ...(host && hostLink ? [`Hosted by ${host}. Questions about the event? Ask the host: ${hostLink}`] : []),
  ];
  return { rows, text };
}

// --- The email ---

/**
 * How many tickets are shown in full, each with its own QR (an inline image). An order with more gets a row for each of the rest (their codes and QR codes are on the
 * ticket page). Eight tickets (about 5KB of HTML each) and the rest of the email stay under
 * TICKET_EMAIL_HTML_BUDGET; a longer title or address can still push the last of them to a row.
 */
export const TICKET_EMAIL_MAX_FULL_TICKETS = 8;

/**
 * The line under several tickets, for `live` tickets still the buyer's (2 or more; none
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

/** The link's words under several tickets. */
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
 * ticket page shows it); none when absent.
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
  const details = ticketDetails(event, siteUrl);
  const when = listed ? ticketEmailWhen(event.startsAt, event.endsAt, zoneOfEvent) : null;
  const reference = orderReference(order.orderId);
  const free = order.totalCents === 0;
  // Support Sheltüh the buyer added (paid orders only): its own line above the total, which includes it.
  const support = !free && order.supportCents && order.supportCents > 0 ? order.supportCents : 0;
  const includes = support ? `incl. booking fees and ${SUPPORT_LABEL}` : "incl. booking fees";
  const refunds = ticketEmailRefundPolicy(order, event, now);
  // Only a published event is shared and linked: its public page exists.
  const eventLink = listed && event.slug ? eventPublicLink(siteUrl, event.slug) : null;
  const share = when && eventLink ? [...tellAFriendLinks(event.title, when.date, eventLink), { label: "Share page", href: eventLink }] : null;
  const typeName = (t: IssuedTicket) => (t.ticketTypeName ? ticketNameWithGroup(t.ticketTypeName, t.group) : "");
  const cardEvent = ticketCardEvent(event, siteUrl);
  const before = ticketBeforeYouGo(event);
  const { lines: summaryLines, bookingFeeCents } = ticketEmailSummaryLines(order);
  const orderDate = ticketOrderDate(order.createdAt, zoneOfEvent);
  const amount = (cents: number) => formatAudExact(cents);
  const headline = "Your tickets are confirmed.";
  const display = { siteUrl, image: EMAIL_DISPLAY.seeUThere };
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

  // Every ticket is shown in full with its own QR, in the order's own numbering, up to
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
  /** A ticket's who line in the plain text: the holder (the buyer, or whoever it was sent to) and its type. */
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
  const footerInput = { siteUrl, tone: "customer" as const };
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
  /** The plain text: each full ticket's code (its QR code is in the full email), then a line for each other ticket (no code). */
  const plainText = (full: number) => {
    const [shown, rest] = split(full);
    return [
      "SHELTÜH",
      "",
      ...kitIntroText(eyebrow, headline, { display, summarySize: "line" }).map((l) => l.replaceAll("’", "'")),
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
      ...(when ? details.text : [EVENT_UNLISTED_TEXT]),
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
        ? ["", KIT_TELL_A_FRIEND, inviteText(event.title, when.date, eventLink), share.map((l) => `${l.label}: ${l.href}`).join(" · ")]
        : []),
      "",
      kitHelpText("customer"),
      "",
      kitFooterText(footerInput),
    ].join("\n");
  };

  // --- HTML ---

  // The design's ticket has no last entry and no line from the host: the plain text has both.
  const drawnEvent = cardEvent && { ...cardEvent, lastEntry: null, ticketNote: null };
  const card = (t: IssuedTicket) =>
    ticketCard({
      siteUrl,
      href: link,
      title: event.title,
      event: drawnEvent,
      // A sent ticket's code is dead and never shown (state "sent" prints none).
      code: t.sent ? "" : t.ticketCode,
      typeName: typeName(t),
      ...(t.seat ? { seat: t.seat } : {}),
      qr: qrOf(t),
      position: { number: numberOf(t), count: total },
      ...(t.sent ? { state: "sent" as const, sentLines: sentCardLines(t) } : {}),
    });

  /**
   * The tickets past the full ones, in ruled rows: "Ticket n of N", the buyer's name and the ticket type, and View
   * (the ticket page: it has no per-ticket address). No code: the page holds them. `rows`: how many get a row (the
   * size budget, below); the rest are one line pointing at the ticket page.
   */
  const otherRows = (rest: IssuedTicket[], rows: number) => {
    if (rest.length === 0) return "";
    const remaining = rest.slice(rows);
    const left = remaining.length;
    const from = left > 0 ? numberOf(remaining[0]) : 0;
    // "Tickets 9–12" only when the rest run on to the last ticket (live tickets shown first can leave gaps).
    const run = remaining.every((t, i) => numberOf(t) === from + i) && from + left - 1 === total;
    const page = `on ${anchor(link, "your ticket page")}.`;
    return kitStack(
      [
        kitRows(
          rest.slice(0, rows).map((t) => ({
            label: `Ticket ${numberOf(t)} of ${total}`,
            html: t.sent
              ? escapeHtml(sentCardLines(t).title) + kitRowLine(escapeHtml(sentCardLines(t).line), KIT.muted)
              : escapeHtml(otherLine(t)) + kitRowLine(anchor(link, "View", ` aria-label="View ticket ${numberOf(t)} of ${total}"`)),
          })),
        ),
        left > 0
          ? kitText(!run ? `Your other tickets are ${page}` : from === total ? `Ticket ${total} is ${page}` : `Tickets ${from}&ndash;${total} are ${page}`, { muted: true })
          : "",
      ],
      16,
    );
  };

  const unlisted = when
    ? ""
    : kitText(`This event is no longer listed. Contact ${anchor(`mailto:${SUPPORT_EMAIL}`, escapeHtml(SUPPORT_EMAIL))} if you have questions.`);

  /** The whole page with the first `full` tickets in full and a row for the next `rows` (the rest one line). */
  const render = (full: number, rows: number) => {
    const body = kitStack([
      kitIntro(eyebrow, headline, { display, summarySize: "line", eyebrowHref: link }),
      ...split(full)[0].map(card),
      { before: 24, html: otherRows(split(full)[1], rows) },
      { before: 24, html: unlisted },
      { before: 24, html: firstLive ? walletButtons(siteUrl, walletLinks, firstIndex, total) : "" },
      { before: 28, html: when ? kitTellAFriend() : "" },
      { before: 16, html: kitFooter(footerInput) },
    ]);
    return kitPage({ title: "Your Sheltüh tickets", preheader: headline, siteUrl, body, tone: "customer", phoneCss: `${ticketPhoneRules(event.title)}\n${WALLET_PHONE_RULES}` });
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
