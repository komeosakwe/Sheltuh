import { supportMailto } from "@/lib/contact";
import { MAX_TRACKING_LINKS_PER_EVENT } from "@/lib/api/types";
import { monthlyPrice, PRO_PRICE_CENTS } from "@/lib/plans";

/**
 * /pricing's copy. FREE_GROUPS lists only what a host can use today; PRO_FEATURES and ENTERPRISE_FEATURES are planned
 * and always shown as not available yet. Move a feature between them only when that changes in the product.
 */

export const PRICING_LEDE =
  "Hosting is free every month. We only charge a fee on paid tickets, and you choose who covers it: you or your buyer.";

export const FREE_PRICE = monthlyPrice(0);
export const PRO_PRICE = monthlyPrice(PRO_PRICE_CENTS);
export const ENTERPRISE_PRICE = "Let’s talk";

export const FREE_STATUS = "Available now";
export const PRO_STATUS = "Coming soon";
export const ENTERPRISE_STATUS = "Not available yet";

/** What the Free band picks out; the comparison has the full list. */
export const FREE_HIGHLIGHTS: readonly string[] = [
  "Sell paid tickets or run free events",
  "Scan tickets at the door with your phone",
  "See views, orders and sales for every event",
  "Find out where your views come from",
  "Keep a waitlist when you sell out",
  "Get your own page that people can follow",
];

/** Everything in Free, in the comparison's groups. */
export const FREE_GROUPS: readonly { title: string; features: readonly string[] }[] = [
  {
    title: "Sell tickets",
    features: [
      "Paid and free tickets",
      "Releases that open when the last one sells out",
      "Promo codes",
      "Waitlist for sold-out events",
      "Listings for events ticketed elsewhere",
      "Your own page, with followers",
    ],
  },
  {
    title: "Run the night",
    features: [
      "Door scanner on your phone",
      "QR code and printable sign",
      "Reminder email to ticket holders",
      "Messages to ticket holders",
    ],
  },
  {
    title: "Know your numbers",
    features: [
      "Views, orders and sales by event",
      "Where your views come from",
      `Up to ${MAX_TRACKING_LINKS_PER_EVENT} tracking links an event`,
      "Check-ins against tickets sold",
      "Orders list for each event",
      "Payouts and yearly statements",
      "CSV downloads",
    ],
  },
];

export interface PlannedFeature {
  title: string;
  body: string;
}

export const PRO_FEATURES: readonly PlannedFeature[] = [
  { title: "Sales pace", body: "This event against your past ones." },
  { title: "Events side by side", body: "Compare your own events with each other." },
  { title: "Returning buyers", body: "A count only, never who they are." },
  { title: "Arrivals through the night", body: "When people came through the door." },
  { title: "Sales by hour and weekday", body: "When your tickets sell." },
  { title: "Ticket release timing", body: "How quickly each release sold." },
];

export const ENTERPRISE_FEATURES: readonly PlannedFeature[] = [
  { title: "Team logins with roles", body: "Give each person their own access." },
  { title: "Reports by venue or promoter", body: "See results across many events." },
  { title: "Settlement report per event", body: "One summary of the money after each event." },
];

export const PRO_MAILTO = supportMailto("Tell me when Pro is ready", "Hi Sheltüh,\n\nPlease tell me when Pro is ready.\n");
export const ENTERPRISE_MAILTO = supportMailto(
  "Enterprise on Sheltüh",
  "Hi Sheltüh,\n\nI’d like to talk about Enterprise.\n\nMy venue or events:\n",
);
