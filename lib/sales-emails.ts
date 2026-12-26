import { describeBookingFeeShort } from "@/lib/fees";
import type { SalesActivity, SalesPerson, SalesTrack } from "@/lib/sales";

export interface SalesEmail {
  subject: string;
  body: string;
}

/** Every sales email says how to stop them (Spam Act 2003; /privacy, "Marketing email", promises it). */
export const STOP_LINE = "Not for you? Reply “stop” and I won’t email again.";

const FIRST: Record<SalesTrack, (org: string) => SalesEmail> = {
  host: (org) => ({
    subject: `Tickets for ${org}’s next event`,
    body: `I saw [one true thing about their last event].

I’m from Sheltüh, a Melbourne ticketing site for creative events. Nothing to pay up front: it’s ${describeBookingFeeShort()} on each paid ticket, and free tickets have no fee.

Could I set up your next event for you to look at? You’d check it before anything goes live.`,
  }),
  venue: (org) => ({
    subject: `Tickets for events at ${org}`,
    body: `I saw [one true thing about their space or what’s on there].

I’m from Sheltüh, a Melbourne ticketing site for creative events. We can sell the tickets for what’s on at yours. Nothing to pay up front: it’s ${describeBookingFeeShort()} on each paid ticket, and free tickets have no fee.

Could I come by and show you, or set up one event as a trial?`,
  }),
  sponsor: (org) => ({
    subject: `${org} at a Melbourne event`,
    body: `I saw [one true thing about what they’ve backed or launched].

I’m from Sheltüh. We’re putting on [event] on [date] for about [number] people who are into [scene], and we’re taking one [category] partner.

Who are you trying to get in front of this year?`,
  }),
  funding: () => ({
    subject: "Sheltüh: event tickets, live in Melbourne",
    body: `I saw you backed [company].

I’m from Sheltüh. We sell tickets for independent events and show people which friends are going, so hosts build a crowd instead of starting again. We’re live in Melbourne, with [number] tickets sold for [number] hosts.

Could I get 20 minutes next week to show you what’s working?`,
  }),
};

const FOLLOW_UPS = [
  "A quick update since I wrote: [one real, useful thing that’s new].\n\nIs this something you look after, or is there someone better for me to ask?",
  "I’ll leave it here so I don’t fill your inbox. If the timing’s wrong, when would be a better time to ask?",
];

/** What the writer needs to know of someone's history: `SalesCard["activity"]` has it. */
export type EmailHistory = Pick<SalesActivity, "emails" | "replied">;

/**
 * The email to start from: a first one, a follow-up, the last one, or an
 * empty answer once they've replied. Someone who said "not now" gets the
 * update, not the last one. [Gaps] are for the sender to fill in.
 */
export function salesEmail(person: SalesPerson, { emails, replied }: EmailHistory, sender: string): SalesEmail {
  const first = FIRST[person.track](person.org || person.name || "[business]");
  const followUp = emails === 1 || person.stage === "closed" ? 0 : 1;
  const middle = replied ? "[your answer]" : emails === 0 ? first.body : FOLLOW_UPS[followUp];
  const greeting = `Hi ${person.name.split(/\s+/)[0] || "[name]"},`;
  const signOff = `${sender || "[your name]"}\nSheltüh\nsheltuh.com.au`;
  const parts = [greeting, middle, signOff, STOP_LINE];
  return { subject: first.subject, body: parts.join("\n\n") };
}

/** Whether we've emailed before, so the next one belongs in that conversation. */
export const hasConversation = ({ emails, replied }: EmailHistory) => emails > 0 || replied;

/** Gmail showing the emails with this address, to answer in the same conversation. */
export const gmailSearchUrl = (email: string) =>
  `https://mail.google.com/mail/#search/${encodeURIComponent(`from:${email} OR to:${email}`)}`;

/** Gmail's own compose window with the email filled in. It opens in whichever account is signed in, and sends nothing. */
export function gmailComposeUrl(to: string, email: SalesEmail): string {
  const query = new URLSearchParams({ view: "cm", fs: "1", to, su: email.subject, body: email.body });
  return `https://mail.google.com/mail/?${query}`;
}
