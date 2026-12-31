/**
 * /organisers, the For organisers page (the search plan's organiser page): what selling tickets on Sheltüh is, for
 * anyone looking for a ticketing platform, signed in or out. Its button goes to the application (/organisers/apply).
 *
 * The words are the search spec's, changed only where a line wasn't true of the product, or where the owner decided
 * otherwise (31 Dec 2026: creative events, not "almost every kind of event"):
 * - Who's going is opt-in: ticket holders choose to show they're going (and the organiser can switch it off).
 * - The waitlist opens by itself when every ticket type sells out, and people are emailed if tickets free up.
 * - The door scanner shows how many people have arrived, not who.
 * - Organisers download their buyers (names and emails, for 12 months after the event), not every attendee.
 * - Followers choose whether to be emailed about new events: "choose to hear".
 * - Payouts go through Stripe once the organiser has set them up; an organiser's first paid event is reviewed
 *   before it goes on sale.
 * The fee is always lib/fees.ts's (describeBookingFeeShort), never typed here.
 */

import { describeBookingFeeShort } from "@/lib/fees";

export const LANDING_TITLE = "Event Ticketing Platform Australia: Sell Tickets | Sheltüh";
export const LANDING_DESCRIPTION =
  "Sell tickets online for your next event. Free to list, no fee on free tickets, and ticket holders can show they’re going. Set up your event on Sheltüh.";

export const LANDING_HEADING = "The event ticketing platform that brings people together";
export const LANDING_INTRO =
  "Sell tickets, check people in and keep your crowd for the next one. Sheltüh is an Australian event ticketing platform for fashion shows, art, live music, pop-ups and markets, and community nights.";

/** The page's one action, to the application. */
export const LANDING_CTA = "Create your event";

/** The id of the h1, which names the hero. */
export const LANDING_TITLE_ID = "organisers-landing-title";

export interface LandingFeature {
  title: string;
  body: string;
  /** A link after the text (Simple pricing's, to /pricing). */
  link?: { href: string; label: string };
}

export function landingFeatures(pricingHref: string): readonly LandingFeature[] {
  return [
    {
      title: "Sell tickets online",
      body: "Set up free or paid tickets and add promo codes. When you sell out, people can join a waitlist, and we email them if tickets free up.",
    },
    {
      title: "Let your crowd bring their friends",
      body: "Ticket holders can choose to show they’re going, so their friends can see who’s coming.",
    },
    {
      title: "Check people in from your phone",
      body: "Scan tickets at the door and see how many people have arrived.",
    },
    {
      title: "Know what’s working",
      body: "Use tracking links to see where your bookings come from, and download your buyer list.",
    },
    {
      title: "Keep your crowd for the next one",
      body: "People can follow you and choose to hear when you announce your next event.",
    },
    {
      title: "Simple pricing",
      body: `Free to list. Free tickets have no fee. Paid tickets are ${describeBookingFeeShort()} each, and you choose who pays it. Buyers always see the full price, fees included.`,
      link: { href: pricingHref, label: "See pricing" },
    },
  ];
}

export const FAQ_TITLE = "Questions";

export interface LandingQuestion {
  question: string;
  answer: string;
}

export function landingQuestions(): readonly LandingQuestion[] {
  return [
    {
      question: "How much does it cost to sell tickets on Sheltüh?",
      answer: `It’s free to list. The fee is ${describeBookingFeeShort()} on each paid ticket, and free tickets have no fee.`,
    },
    {
      question: "Who pays the ticket fee?",
      answer: "You choose. Your buyers can cover it, or you can.",
    },
    {
      question: "What kinds of events can I list?",
      answer: "Creative events, from fashion shows, art and live music to pop-ups, markets and community nights.",
    },
    {
      question: "How do I get paid?",
      answer: "Your ticket sales are paid out through Stripe, once you’ve set up payouts.",
    },
    {
      question: "How do I get started?",
      answer:
        "Apply, and a real person will check your details. Once you’re approved, add your event. Your first paid event is checked before it goes on sale.",
    },
    {
      question: "How is Sheltüh different from other ticketing platforms?",
      answer:
        "Ticket holders can choose to show they’re going, so each booking gives their friends a reason to come. People can also follow you and choose to hear about your next event.",
    },
  ];
}
