import type { PaymentExceptionDetails, PaymentExceptionKind } from "@/lib/api/types";
import { formatAudExact } from "@/lib/format";
import { subjectLine, type EmailMessage } from "./email";
import {
  type AdminButton,
  type AdminDot,
  ADMIN_FOOTER_LINE,
  adminBanner,
  adminBox,
  adminButtons,
  adminFooter,
  adminIntro,
  adminPage,
  adminPath,
  type AdminRow,
  adminRows,
  adminRowsText,
} from "./email-admin-kit";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { emailWeekdayTime } from "./ticket-email";

/**
 * The ops alert about one payment exception (docs/architecture.md, "Refunds
 * made in Stripe"), sent to OPS_ALERT_EMAIL. Deliberately thin: the order's
 * short reference, amounts (its Support Sheltüh amount included, to split a
 * refund: docs/supabase-setup.md, "Refunding a paid order"), statuses and
 * Stripe's event id. Never the buyer's
 * address, the order id (the confirmation page's credential) or the payment
 * intent: the admin API (GET /api/admin/payment-exceptions) has the rest.
 *
 * Both alerts use the admin emails' layout (lib/server/email-admin-kit.ts):
 * the banner, a status line, the heading (the kind and the order's reference,
 * or the event), the urgent line as the lead, the details as rows, what to do,
 * then the buttons and where it is in Admin. The plain text says the same, in
 * the same order.
 */
export interface OpsAlert {
  kind: PaymentExceptionKind;
  /** The order's short reference ("#7C1F2E0A"), when the payment is matched to an order. */
  reference?: string;
  orderStatus?: string;
  /** Needs a person first (paymentExceptionUrgent, lib/server/records.ts). */
  urgent: boolean;
  details: PaymentExceptionDetails;
  stripeEventId?: string;
  openedAt: Date;
}

const TITLES: Record<PaymentExceptionKind, string> = {
  refund_not_completed: "Refund not completed",
  partial_refund: "Partial refund",
  manual_refund_required: "Manual refund required",
  amount_mismatch: "Payment amount mismatch",
  transfer_failed: "Organiser payout failed",
  transfer_reversal_required: "Transfer to reverse",
  payment_dispute: "Payment disputed",
};

/** Said wherever a `manual_refund_required` exception is to be resolved (settledByPerson, ./handlers/orders.ts). */
const RESOLVING_ENDS_REFUNDS = "Resolving it ends automatic refunds of this payment: any refund after that is yours to make in Stripe.";

const ACTIONS: Record<PaymentExceptionKind, string> = {
  refund_not_completed:
    "Check the refund in the Stripe dashboard. If the buyer hasn't been repaid, refund them again there " +
    "(nothing is refunded or restored automatically), then resolve the exception with a note.",
  partial_refund:
    "The order stays paid and its tickets stay valid. Decide whether to refund the rest in the Stripe " +
    "dashboard (that voids the order), then resolve the exception with a note.",
  manual_refund_required:
    "The automatic refund couldn't be made: it couldn't be requested, Stripe refused it, or it hadn't gone through " +
    "after a day. Check the payment in the Stripe dashboard and refund it there if it hasn't been. Refund it only in " +
    "the Stripe dashboard, never by bank transfer or cash: Sheltüh can't see those. Then resolve the exception with a " +
    "note. " +
    RESOLVING_ENDS_REFUNDS,
  amount_mismatch:
    "Stripe charged a different amount or currency from the order's total, so no tickets were issued, the " +
    "order was marked failed and the payment is being refunded in full automatically (transfer reversed and " +
    "application fee refunded). Check the payment and its refund in the Stripe dashboard, find out how the " +
    "amount came to differ, then resolve the exception with a note.",
  transfer_failed:
    "An organiser's payout (a transfer, sent 2 days after their event) couldn't be sent: Stripe refused it or the " +
    "platform balance couldn't cover it. Fix the cause (top up the balance, or check the organiser's Stripe " +
    "account), then retry it from the admin transfers list (POST /api/admin/transfers/{id}/action with " +
    "action retry). It resolves itself once the transfer is sent. To pay the organiser by hand instead, " +
    "cancel the transfer and resolve the exception with a note.",
  transfer_reversal_required:
    "The order was refunded after the organiser's share had already been transferred to them. Stripe doesn't " +
    "take a transfer back by itself, so the refund came out of the platform's own balance. Reverse the " +
    "transfer in the Stripe dashboard (Connect, Transfers, the transfer, Reverse; docs/supabase-setup.md, " +
    "\"Reversing a transfer after a late refund\"), then resolve the exception with a note. If the details say " +
    "transfer_after_cancel, an admin cancelled the payout and a transfer reached the organiser anyway: reverse " +
    "that transfer in Stripe, or if the organiser was also paid by hand, keep one payment and reverse the other. " +
    "If the details say refunded_outcome_unknown, the order was refunded in full while the payout may or may not " +
    "have been made (a request whose answer was lost): the payout is held and nothing was cancelled. Cancel it in " +
    "the admin transfers list: the app asks Stripe first, and if Stripe has the transfer it is recorded as sent and " +
    "this exception becomes a reversal to do; if Stripe has none the payout is cancelled and this exception resolves.",
  payment_dispute:
    "A buyer's bank disputed this payment. Answer it in the Stripe dashboard (Payments, Disputes) by its date. The order " +
    "isn't changed. It resolves itself if it's won; if it's lost, settle it with the organiser, then resolve it with a note.",
};

/**
 * `manual_refund_required` exceptions about a paid order whose event never
 * arrived and that wasn't settled (UnsettledReason, ./handlers/orders.ts):
 * the refund is a person's decision here, so they read differently.
 */
const UNSETTLED: Record<string, { title: string; action: string }> = {
  event_ended: {
    title: "Paid order found after its event ended",
    action:
      "Stripe has this payment but its webhook event never settled the order, and the event is over: no tickets were issued " +
      "and nothing was refunded. If the buyer didn't get in, refund the payment in full in the Stripe dashboard (the order is " +
      "then marked refunded by itself). Refund it only in the Stripe dashboard. Then resolve the exception with a note. " +
      RESOLVING_ENDS_REFUNDS,
  },
  payment_disputed: {
    title: "Disputed payment with no tickets issued",
    action:
      "Stripe has this payment but its webhook event never settled the order, and the buyer's bank has disputed it: no tickets " +
      "were issued. Don't refund it: accept the dispute in the Stripe dashboard (Payments, Disputes), which returns the money. " +
      "If it's closed in our favour instead, the buyer has paid and has no tickets: resend the payment event (Developers, " +
      "Webhooks) to issue them, or refund the payment there. Then resolve the exception with a note. " +
      RESOLVING_ENDS_REFUNDS,
  },
  payment_unchecked: {
    title: "Paid order that couldn't be checked",
    action:
      "Stripe says this order's checkout was completed, but its webhook event never settled the order and the payment " +
      "couldn't be checked or settled without it: no tickets were issued. Look the payment up in the Stripe dashboard. If it " +
      "stands, resend its event (Developers, Webhooks); if not, refund the rest there. Refund it only in the Stripe dashboard, " +
      "never by bank transfer or cash: Sheltüh can't see those, and the order may still settle by itself, which closes this " +
      "exception. Otherwise resolve it with a note. " +
      RESOLVING_ENDS_REFUNDS,
  },
};

const unsettled = (alert: OpsAlert) =>
  alert.kind === "manual_refund_required" && alert.details.reason ? UNSETTLED[alert.details.reason] : undefined;

const URGENT: Partial<Record<PaymentExceptionKind, string>> = {
  refund_not_completed: "URGENT: the order was voided (its tickets are void) but the refund didn't complete.",
  amount_mismatch: "URGENT: a payment didn't match its order. Check it, and its automatic refund, in Stripe.",
  transfer_reversal_required:
    "URGENT: an organiser holds money they shouldn't (a refunded order, or a cancelled payout that was sent anyway). Reverse the transfer in the Stripe dashboard.",
  payment_dispute: "URGENT: a payment is disputed. It's lost unless it's answered in Stripe by its date.",
};

/**
 * An amount in a currency's minor unit, with the currency's code: Intl's
 * digits for that currency (0 for JPY or KRW, 3 for KWD, 2 for most), so a
 * zero-decimal amount isn't divided by 100. A code Intl can't format: the
 * raw minor units.
 */
export function minorUnits(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  try {
    const digits = new Intl.NumberFormat("en-AU", { style: "currency", currency: code }).resolvedOptions().maximumFractionDigits ?? 2;
    const number = new Intl.NumberFormat("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false });
    return `${number.format(amount / 10 ** digits)} ${code}`;
  } catch {
    return `${amount} ${code} (minor units)`;
  }
}

/** Only Stripe's own id shapes reach the email. */
function stripeEventId(value: string | undefined): string | undefined {
  return value && /^evt_[A-Za-z0-9_]{1,250}$/.test(value) ? value : undefined;
}

export function opsAlertLines(alert: OpsAlert): string[] {
  const { details } = alert;
  const lines: string[] = [];
  if (alert.urgent) {
    lines.push(URGENT[alert.kind] ?? "URGENT: check it first.");
  }
  lines.push(`Order: ${alert.reference ?? "not matched to an order yet"}`);
  if (alert.orderStatus ?? details.orderStatus) lines.push(`Order status: ${alert.orderStatus ?? details.orderStatus}`);
  if (details.refundStatus) lines.push(`Refund status: ${details.refundStatus}`);
  if (details.refundAmountCents !== undefined) lines.push(`Refund amount: ${formatAudExact(details.refundAmountCents)}`);
  if (details.amountRefundedCents !== undefined) lines.push(`Refunded so far: ${formatAudExact(details.amountRefundedCents)}`);
  if (details.amountChargedCents !== undefined) {
    // In the session's currency (its minor unit); A$ when it's AUD or unknown.
    const charged =
      details.currency && details.currency !== "aud"
        ? minorUnits(details.amountChargedCents, details.currency)
        : formatAudExact(details.amountChargedCents);
    lines.push(`Amount charged: ${charged}`);
  } else if (details.currency) {
    lines.push(`Currency charged: ${details.currency.toUpperCase()}`);
  }
  if (details.totalCents !== undefined) lines.push(`Order total: ${formatAudExact(details.totalCents)}`);
  if (details.transferAmountCents !== undefined) {
    lines.push(`Organiser's share (the transfer): ${formatAudExact(details.transferAmountCents)}`);
  }
  if (details.supportCents !== undefined) lines.push(`Support Sheltüh (in the total, Sheltüh's): ${formatAudExact(details.supportCents)}`);
  if (details.source) lines.push(`Refund made by: ${details.source === "sheltuh" ? "Sheltüh (automatic)" : "the Stripe dashboard"}`);
  const eventId = stripeEventId(alert.stripeEventId);
  if (eventId) lines.push(`Stripe event: ${eventId}`);
  lines.push(`Opened: ${alert.openedAt.toISOString()}`);
  return lines;
}

/** Why the reader got an ops alert (the footer's reason line). */
const REASON = "You’re getting this because this address gets Sheltüh’s ops alerts.";

/** The Stripe dashboard: the event, when there is one, else its payments list. */
function stripeLink(eventId: string | undefined): string {
  return eventId ? `https://dashboard.stripe.com/events/${eventId}` : "https://dashboard.stripe.com/payments";
}

/** "Label: value" lines as admin rows (the label up to the first ": "). */
function rowsOf(lines: ReadonlyArray<string>): AdminRow[] {
  return lines.map((line) => {
    const at = line.indexOf(": ");
    return at > 0 ? { label: line.slice(0, at), value: line.slice(at + 2) } : { label: "Note", value: line };
  });
}

interface OpsEmail {
  title: string;
  preheader: string;
  banner: { text: string; tone: "orange" | "black" };
  dot: AdminDot;
  status: string;
  heading: string;
  lead?: string;
  rows: AdminRow[];
  box: { title: string; lines: string[] };
  buttons: AdminButton[];
  path: string;
  siteUrl: string;
}

/** The admin emails' layout (lib/server/email-admin-kit.ts), with a banner. The headings name an order or an event, so they are live type. */
function renderOpsEmail(e: OpsEmail): { text: string; html: string } {
  const text = [
    e.title,
    "",
    e.banner.text,
    e.status,
    e.heading,
    ...(e.lead ? [e.lead] : []),
    "",
    ...adminRowsText(e.rows),
    "",
    e.box.title.toUpperCase(),
    ...e.box.lines,
    "",
    ...e.buttons.map((b) => `${b.label}: ${b.href}`),
    `In Admin: ${e.path}`,
    "",
    REASON,
    ADMIN_FOOTER_LINE,
  ].join("\n");
  const html = adminPage({
    title: e.title,
    preheader: e.preheader,
    siteUrl: e.siteUrl,
    blocks: [
      adminBanner(e.banner.text, e.banner.tone),
      { before: 32, html: adminIntro({ dot: e.dot, status: e.status, heading: e.heading, ...(e.lead ? { lead: e.lead } : {}) }) },
      { before: 32, html: adminRows(e.rows) },
      { before: 32, html: adminBox(e.box.title, e.box.lines) },
      adminButtons(e.buttons),
      { before: 14, html: adminPath(e.path) },
      { before: 48, html: adminFooter(REASON) },
    ],
  });
  return { text, html };
}

/** "the order was voided…" → "The order was voided…". */
function sentenceCase(line: string): string {
  return line.charAt(0).toUpperCase() + line.slice(1);
}

export function buildOpsAlertEmail(to: string, alert: OpsAlert, siteUrl: string): EmailMessage {
  const title = unsettled(alert)?.title ?? TITLES[alert.kind];
  const subject = subjectLine(
    `${alert.urgent ? "URGENT: " : ""}Sheltüh payment exception: ${title}${alert.reference ? ` ${alert.reference}` : ""}`,
  );
  const lines = opsAlertLines(alert);
  // opsAlertLines puts the urgent line first; the rows are the rest, the opening time in the frame's form.
  const [urgent, details] = alert.urgent ? [lines[0], lines.slice(1)] : [undefined, lines];
  const rows = rowsOf(details).map((r) =>
    r.label === "Opened" ? { label: "Opened", value: emailWeekdayTime(alert.openedAt), mono: true } : r.label === "Order" || r.label === "Stripe event" ? { ...r, mono: true } : r,
  );
  const api = `${siteUrl}/api/admin/payment-exceptions`;
  const eventId = stripeEventId(alert.stripeEventId);
  const { text, html } = renderOpsEmail({
    title,
    // The urgent line, or the order line: the first of the lines.
    preheader: lines[0],
    banner: { text: alert.urgent ? "Ops alert · Urgent payment problem" : "Ops alert · Payment problem", tone: "orange" },
    dot: alert.urgent ? "orange" : "black",
    status: `Payments · ${alert.urgent ? "Needs a person now" : "Needs a look"}`,
    heading: alert.reference ? `${title}: order ${alert.reference}.` : `${title}.`,
    ...(urgent ? { lead: sentenceCase(urgent.replace(/^URGENT: /, "")) } : {}),
    rows,
    box: { title: "What to do", lines: [unsettled(alert)?.action ?? ACTIONS[alert.kind], `Open exceptions: GET ${api} (admin sign-in).`] },
    buttons: [
      { label: "Open payouts", href: `${siteUrl}/admin/payouts`, kind: "primary" },
      { label: "Open in Stripe", href: stripeLink(eventId), kind: "secondary" },
    ],
    path: "Admin → Payouts",
    siteUrl,
  });
  return { to, subject, text, html, inlineImages: [ticketWordmarkImage()] };
}

/**
 * The ops alert about a surge of paid checkouts for one event (the
 * alert-only circuit breaker, CHECKOUT_LIMITS.perEventAlert): the event's
 * title and id (both public), the threshold and when the alert was queued.
 * No client data: the per-client counters only hold keyed hashes.
 */
export interface CheckoutSurgeAlert {
  eventId: string;
  eventTitle: string;
  /** The event page's slug, when it has one. */
  eventSlug?: string;
  threshold: number;
  window: string;
  queuedAt: Date;
}

export function buildCheckoutSurgeAlertEmail(to: string, alert: CheckoutSurgeAlert, siteUrl: string): EmailMessage {
  const title = "Checkout surge";
  const eventTitle = subjectLine(alert.eventTitle);
  const subject = subjectLine(`Sheltüh ops alert: ${title} for ${alert.eventTitle}`);
  const started = `More than ${alert.threshold} new paid checkouts in ${alert.window}`;
  const page = alert.eventSlug ? `${siteUrl}/events/${encodeURIComponent(alert.eventSlug)}` : undefined;
  const rows: AdminRow[] = [
    { label: "Event", value: eventTitle },
    { label: "Event id", value: alert.eventId, mono: true },
    { label: "Checkouts started", value: started },
    { label: "Queued", value: emailWeekdayTime(alert.queuedAt), mono: true },
    { label: "Event page", value: page ?? "None right now", mono: page !== undefined },
  ];
  const { text, html } = renderOpsEmail({
    title,
    preheader: `More than ${alert.threshold} new paid checkouts were started for it within ${alert.window}.`,
    banner: { text: "Ops alert · Checkout surge", tone: "black" },
    dot: "black",
    status: "Checkout · Traffic spike",
    heading: `Checkout traffic is high for ${eventTitle}.`,
    lead: "Nothing is broken — this is a heads-up.",
    rows,
    box: {
      title: "Keep an eye on",
      lines: [
        "Nobody was refused: this limit only alerts (per-client limits still apply).",
        "Not a real on-sale? Someone may be starting unpaid checkouts from many addresses: unpaid ones close on their own, and give back any tickets they held, within about 20 minutes.",
        "Check the event’s pending orders and the hosting logs, and block abusive traffic at the firewall if needed. At most one alert per event per window.",
        "Trending: boost or keep it out from Admin → Trending.",
      ],
    },
    buttons: [{ label: "Open event in Admin", href: `${siteUrl}/admin/events/${encodeURIComponent(alert.eventId)}/orders`, kind: "primary" }],
    path: "Admin → Events → Published",
    siteUrl,
  });
  return { to, subject, text, html, inlineImages: [ticketWordmarkImage()] };
}

/**
 * A one-off alert about the payment set-up or a payment, with no payment
 * exception behind it (lib/server/ops-notice.ts). As thin as the others:
 * short order references, amounts and Stripe's own ids; never a buyer.
 */
export interface OpsNotice {
  /** A fixed title: also the log line and the Sentry issue. */
  title: string;
  /** One sentence under the heading. */
  lead: string;
  /** "Label: value" lines. */
  facts: string[];
  /** What to do, a line each. */
  todo: string[];
  stripeEventId?: string;
  /** What it's about, when it isn't payments: the banner's words, the status line's and where in Admin to look. */
  area?: { banner: string; status: string; path: string };
  /** The one button, when it isn't Stripe: its label, and a path on this site. */
  button?: { label: string; path: `/${string}` };
  raisedAt: Date;
}

export function buildOpsNoticeEmail(to: string, notice: OpsNotice, siteUrl: string): EmailMessage {
  const eventId = stripeEventId(notice.stripeEventId);
  const { area = { banner: "Payments", status: "Payments · Needs a look", path: "Admin → Payouts" }, button } = notice;
  const { text, html } = renderOpsEmail({
    title: notice.title,
    preheader: notice.lead,
    banner: { text: `Ops alert · ${area.banner}`, tone: "orange" },
    dot: "orange",
    status: area.status,
    heading: `${notice.title}.`,
    lead: notice.lead,
    rows: [
      ...rowsOf(notice.facts),
      ...(eventId ? [{ label: "Stripe event", value: eventId, mono: true }] : []),
      { label: "Raised", value: emailWeekdayTime(notice.raisedAt), mono: true },
    ],
    box: { title: "What to do", lines: notice.todo },
    buttons: [
      button
        ? { label: button.label, href: `${siteUrl}${button.path}`, kind: "primary" }
        : { label: "Open in Stripe", href: stripeLink(eventId), kind: "primary" },
    ],
    path: area.path,
    siteUrl,
  });
  return { to, subject: subjectLine(`Sheltüh ops alert: ${notice.title}`), text, html, inlineImages: [ticketWordmarkImage()] };
}
