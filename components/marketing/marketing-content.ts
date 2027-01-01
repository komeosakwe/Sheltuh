/**
 * Every word of the marketing-services preview, in one place so the owner can replace it: the /marketing page and
 * each way to it (the home page's For organisers card, the dashboard Overview's card, /organisers, /pricing's second
 * plan and the footer). DRAFT copy (Jan 2027), not yet approved by the owner.
 *
 * Email: only ever to members who opted in to Sheltüh's emails, each with an unsubscribe link (Spam Act 2003). Keep
 * that wording if the copy changes. Featured spots are marked as featured, so a paid placement is never passed off as
 * an editorial pick (Australian Consumer Law).
 *
 * Prices: `priceFromCents` null shows "Price on request". Set it (integer cents) to show "From A$…" (lib/format.ts).
 */

import { supportMailto } from "@/lib/contact";

// --- /marketing ---------------------------------------------------------------------------------------------------

export const MARKETING_TITLE = "Event marketing services | Sheltüh";
export const MARKETING_DESCRIPTION =
  "Social ads, creator posts, member emails and featured spots, planned and run for your event by the Sheltüh team.";

export const MARKETING_EYEBROW = "For organisers";
export const MARKETING_HEADING = "Marketing for your event";
export const MARKETING_INTRO = "Our team plans and runs the marketing that fills your room, then shows you what worked.";
/** Every button to the enquiry (owner, Jan 2027): the hero's, and each way to the page. */
export const ENQUIRE_NOW = "Enquire now";

/** The hero's button, to the enquiry form. */
export const MARKETING_CTA = ENQUIRE_NOW;

/** The id of the h1, which names the hero. */
export const MARKETING_TITLE_ID = "marketing-title";

export const SERVICES_EYEBROW = "What we do";
export const SERVICES_TITLE = "Pick what your event needs";
/** Said where a service has no price yet. */
export const PRICE_ON_REQUEST = "Price on request";

export interface MarketingService {
  title: string;
  body: string;
  points: readonly [string, string, string];
  /** "From A$…", in integer cents; null until the owner sets one ("Price on request"). */
  priceFromCents: number | null;
}

export const MARKETING_SERVICES: readonly MarketingService[] = [
  {
    title: "Social ads",
    body: "Paid ads on Instagram, TikTok and Facebook, shown to people near your venue.",
    points: [
      "Made from your event’s photos and video",
      "Aimed by area, age and interests",
      "Spend and results shared with you each week",
    ],
    priceFromCents: null,
  },
  {
    title: "Creator and influencer push",
    body: "Local creators who fit your scene, posting about your event.",
    points: [
      "Creators you choose with us",
      "Briefs, content and timing handled for you",
      "A tracking link for each creator",
    ],
    priceFromCents: null,
  },
  {
    title: "Email to Sheltüh members who opted in",
    body: "Your event in a Sheltüh email, sent only to members who’ve chosen to hear from us.",
    points: [
      "Only to members who opted in to our emails",
      "Every email has an unsubscribe link",
      "Sent close to your on-sale or event date",
    ],
    priceFromCents: null,
  },
  {
    title: "Featured spot on Sheltüh",
    body: "Your event at the top of Sheltüh, where people look for something to do.",
    points: [
      "A featured place on the home page",
      "Marked as featured, so it’s clear it’s promoted",
      "Booked for the weeks that matter to you",
    ],
    priceFromCents: null,
  },
];

export const STEPS_EYEBROW = "How it works";
export const STEPS_TITLE = "From first chat to a full room";

export interface MarketingStep {
  title: string;
  body: string;
}

export const MARKETING_STEPS: readonly MarketingStep[] = [
  { title: "Tell us about your event", body: "Fill in the form with your event, its date and your budget." },
  { title: "We plan it with you", body: "We suggest a mix of services and a price, and change it until it’s right." },
  { title: "We run it and report back", body: "We run it, then show you what it sold, using your tracking links." },
];

// --- The enquiry form (a preview: nothing is sent) ----------------------------------------------------------------

export const ENQUIRY_ID = "enquire";
export const ENQUIRY_EYEBROW = "Enquire";
export const ENQUIRY_TITLE = "Tell us about your event";
export const ENQUIRY_INTRO = "We’ll come back to you with a plan and a price.";

export const ENQUIRY_LABELS = {
  name: "Your name",
  email: "Email",
  organisation: "Organisation (optional)",
  eventName: "Event name (optional)",
  eventDate: "Event date (optional)",
  budget: "Budget (optional)",
  message: "What would you like help with? (optional)",
} as const;

export const BUDGET_PLACEHOLDER = "Choose a range";
export const BUDGET_RANGES = [
  { value: "under-1k", label: "Under A$1,000" },
  { value: "1k-5k", label: "A$1,000–5,000" },
  { value: "5k-20k", label: "A$5,000–20,000" },
  { value: "20k-plus", label: "A$20,000+" },
] as const;

export type BudgetRange = (typeof BUDGET_RANGES)[number]["value"];

export const ENQUIRY_ERRORS = {
  name: "Enter your name.",
  email: "Enter your email.",
  emailInvalid: "Enter a valid email address.",
  fix: "Please fix the highlighted fields.",
} as const;

export const ENQUIRY_SUBMIT = "Send enquiry";
/** Before the Privacy Policy link, under the form (Privacy Act, APP 5). */
export const ENQUIRY_PRIVACY_LEAD = "We use these details only to reply about your event.";
export const ENQUIRY_PRIVACY_LINK = "Privacy Policy";

/** Shown after a valid submit: the form is a preview and sends nothing. */
export const ENQUIRY_PREVIEW_TITLE = "Preview: enquiries aren’t sent yet";
export const ENQUIRY_PREVIEW_BODY = "Nothing was sent. Until this form is switched on, email us about your event.";
export const ENQUIRY_PREVIEW_EMAIL = "Email us instead";
export const ENQUIRY_MAILTO = supportMailto(
  "Marketing enquiry",
  "Hi Sheltüh,\n\nI’d like to talk about marketing for my event.\n\nEvent:\nDate:\nBudget:\n",
);

// --- Ways to the page --------------------------------------------------------------------------------------------

/** The home page's For organisers card (CreatorsCard). */
export const HOME_MARKETING_BUTTON = ENQUIRE_NOW;
export const HOME_PRICING_LINK = "See pricing";

/** The dashboard Overview's card. */
export const DASHBOARD_PROMO_TITLE = "Want a bigger crowd?";
export const DASHBOARD_PROMO_BODY = "Our team can run your marketing.";
export const DASHBOARD_PROMO_LINK = ENQUIRE_NOW;
export const DASHBOARD_PROMO_DISMISS = "Hide this suggestion";

/** /organisers, between the feature cards and the questions. */
export const ORGANISERS_PROMO_TITLE = "Want us to do the marketing?";
export const ORGANISERS_PROMO_BODY = "Our team can run ads, creator posts and member emails for your event.";
export const ORGANISERS_PROMO_BUTTON = ENQUIRE_NOW;

/** /pricing's plan card, in place of Enterprise. No numbers here: the card has none. */
export const PRICING_MARKETING_NAME = "Managed marketing";
/** The plan switch's word for it: "Managed marketing" wraps to two lines in the switch on a phone. */
export const PRICING_MARKETING_SWITCH = "Marketing";
export const PRICING_MARKETING_FIGURE = "Let’s talk";
export const PRICING_MARKETING_NOTE = "run by our team, priced for each event";
export const PRICING_MARKETING_FEATURES: readonly string[] = [
  "Social ads",
  "Creator and influencer push",
  "Emails to members who opted in",
  "Featured spot on Sheltüh",
];
export const PRICING_MARKETING_ACTION = ENQUIRE_NOW;

/** The footer's Explore group. */
export const FOOTER_MARKETING_LABEL = "Marketing";
