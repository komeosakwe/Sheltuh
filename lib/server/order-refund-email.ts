import { publicEventUrl } from "@/lib/event-url";
import { formatAudExact } from "@/lib/format";
import { subjectLine, type EmailMessage } from "./email";
import { EMAIL_DISPLAY } from "./email-display";
import { kitButtons, kitFooter, kitFooterText, kitHelpText, kitIntro, kitIntroText, kitNotice, kitPage, kitStack, kitText } from "./email-kit";
import { escapeHtml } from "./email-layout";
import { ticketWordmarkImage } from "./email-ticket-layout";
import { orderReference } from "./order-reference";

/**
 * To a buyer whose payment went through but whose tickets couldn't be issued:
 * the event sold out, or stopped taking bookings, first
 * (docs/architecture.md, "Payment checks and alerts"). Says what the order's
 * page says (components/CheckoutConfirmation.tsx): no tickets, refunded in
 * full. Transactional. Sent when the refund is asked for, so it says when to
 * expect the money, never that it has arrived. The event page is linked only
 * while it's public.
 */
export function buildOrderNotReservedEmail(
  to: string,
  order: { orderId: string; eventTitle: string; totalCents: number },
  event: { slug?: string; status: string } | undefined,
  siteUrl: string,
): EmailMessage {
  const title = subjectLine(order.eventTitle);
  const headline = "We couldn’t reserve your tickets.";
  const total = formatAudExact(order.totalCents);
  const reference = orderReference(order.orderId);
  const lead = `${title} sold out or stopped taking bookings before your payment was confirmed, so no tickets were issued. You’re being refunded in full.`;
  const refund = [
    `Refund: ${total}, everything you paid.`,
    "It goes back to the card you paid with. Banks usually take 5 to 10 business days to show it.",
    `Order ${reference}. You don’t need to do anything.`,
  ];
  const eventLink = event?.status === "published" && event.slug ? publicEventUrl(event.slug, siteUrl) : null;
  const display = { siteUrl, image: EMAIL_DISPLAY.notReserved };
  const footer = { siteUrl, tone: "customer" as const, reason: `You’re getting this because you paid for tickets to ${title} on Sheltüh.` };
  const text = [
    ...kitIntroText("Your order", headline, { display }),
    "",
    lead,
    "",
    "YOUR REFUND",
    ...refund,
    ...(eventLink ? ["", `See the event: ${eventLink}`] : []),
    "",
    kitHelpText("customer"),
    "",
    kitFooterText(footer),
  ].join("\n");
  const html = kitPage({
    title: headline,
    preheader: `You’re being refunded ${total} in full.`,
    siteUrl,
    tone: "customer",
    body: kitStack([
      kitIntro("Your order", headline, { display }),
      kitText(escapeHtml(lead)),
      kitNotice("Your refund", refund.map(escapeHtml)),
      ...(eventLink ? [kitButtons(siteUrl, [{ label: "See the event", href: eventLink, kind: "primary", large: true }])] : []),
      kitFooter(footer),
    ]),
  });
  return { to, subject: subjectLine(`Your tickets weren’t reserved: ${order.eventTitle}`), text, html, inlineImages: [ticketWordmarkImage()] };
}
