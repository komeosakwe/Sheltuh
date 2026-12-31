import { supportMailto } from "@/lib/contact";

/**
 * /pricing's copy, as the owner's "One plan at a time" design has it (Dec 2026). Numbers are never here: the ticket
 * fee is lib/fees.ts and Pro's price lib/plans.ts. Pro and Enterprise are planned, and always shown as coming soon:
 * change a value below only when it changes in the product.
 */

export type PlanKey = "pro" | "enterprise";

/** The plan card's two sides, in the switch's order. */
export const PLAN_KEYS: readonly PlanKey[] = ["pro", "enterprise"];

export const PLAN_NAMES: Record<PlanKey, string> = { pro: "Pro", enterprise: "Enterprise" };

/** Under Pro's price (lib/plans.ts PRO_PRICE_CENTS). */
export const PRO_NOTE = "a month incl. GST, planned price, coming soon";
export const PRO_FEATURES: readonly string[] = [
  "Everything in Free",
  "Sales pace",
  "Events side by side",
  "Returning buyers",
  "Sales by hour and weekday",
];
export const PRO_ACTION = "Tell me when it’s ready";
export const PRO_MAILTO = supportMailto("Tell me when Pro is ready", "Hi Sheltüh,\n\nPlease tell me when Pro is ready.\n");

/** Enterprise has no price: this stands where Pro's is. */
export const ENTERPRISE_PRICE = "Let’s talk";
export const ENTERPRISE_NOTE = "for venues and busy hosts, coming soon";
export const ENTERPRISE_FEATURES: readonly string[] = [
  "Team logins with roles",
  "Reports by venue or promoter",
  "Settlement report per event",
];
export const ENTERPRISE_ACTION = "Talk to us";
export const ENTERPRISE_MAILTO = supportMailto(
  "Enterprise enquiry",
  "Hi Sheltüh,\n\nI’d like to talk about Enterprise.\n\nMy venue or events:\n",
);

/**
 * A comparison cell. `included`: you can use it today. `planned`: it will be in the plan, which isn't on sale yet.
 * `none`: not in it. `some` and `ask` are said in words.
 */
export type Availability = "included" | "planned" | "none" | "some" | "ask";

/** The comparison's columns after Feature. `others` is the other ticketing sites (COMPARE_NOTE names them). */
export const COMPARE_COLUMNS = [
  { key: "free", name: "Free", status: "Now" },
  { key: "pro", name: "Pro", status: "Coming soon" },
  { key: "enterprise", name: "Enterprise", status: "Coming soon" },
  { key: "others", name: "Others", status: "Now" },
] as const;

export interface CompareRow {
  feature: string;
  /** Free, Pro, Enterprise, Others. */
  values: readonly [Availability, Availability, Availability, Availability];
}

export const COMPARE_ROWS: readonly CompareRow[] = [
  { feature: "Creative events only", values: ["included", "planned", "planned", "none"] },
  { feature: "See who’s going", values: ["included", "planned", "planned", "some"] },
  { feature: "List events ticketed elsewhere", values: ["included", "planned", "planned", "some"] },
  { feature: "Promo codes and waitlists", values: ["included", "planned", "planned", "included"] },
  { feature: "Your own page with followers", values: ["included", "planned", "planned", "included"] },
  { feature: "Door scanner on your phone", values: ["included", "planned", "planned", "included"] },
  { feature: "Sales, views and tracking links", values: ["included", "planned", "planned", "included"] },
  { feature: "Sales pace and returning buyers", values: ["none", "planned", "ask", "some"] },
  { feature: "Team logins and venue reports", values: ["none", "none", "planned", "some"] },
];

/** Who "Others" are, where their column comes from and when, and what "Some" means. Re-check before changing the date. */
export const COMPARE_NOTE =
  "Others are Humanitix, Eventbrite and Luma, from their websites, December 2026. “Some” means at least one offers it.";
