import { ApiError } from "@/lib/api/client";
import type { HostPlan, OrganiserStatus } from "@/lib/api/types";
import { formatDayLong } from "@/lib/analytics-format";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { formatEventDateKey } from "@/lib/format";
import { monthlyPrice, PRO_PRICE_CENTS } from "@/lib/plans";
import type { StatusPillTone } from "@/components/dashboard/ui/StatusPill";

/** The host's own plan page. */
export const PRO_HREF = "/dashboard/pro";
/** Where a host picks events to put side by side. */
export const COMPARE_HREF = "/dashboard/analytics/compare";

/** "A$19 a month", as /pricing words it. */
export const PRO_PRICE = monthlyPrice(PRO_PRICE_CENTS);

/** What Pro has today (not what /pricing says is planned). */
export const PRO_REPORTS: readonly { title: string; body: string }[] = [
  { title: "Sales pace", body: "This event against your past ones." },
  { title: "When tickets sell", body: "Your orders by hour and weekday." },
  { title: "Arrivals", body: "When people came through the door." },
  { title: "Ticket releases", body: "How quickly each release sold." },
  { title: "Events side by side", body: "Compare 2 to 5 of your own events." },
];

/** The day an instant falls on in Melbourne, in full: "31 March 2027". */
function dayOf(iso: string): string {
  return formatDayLong(formatEventDateKey(iso));
}

export interface PlanView {
  pill: string;
  tone: StatusPillTone;
  headline: string;
  lines: string[];
}

/** What a host's plan is, in words: where they stand, until when, and whether they'll be charged. */
export function describePlan(plan: HostPlan, status: OrganiserStatus | null, now: number = Date.now()): PlanView {
  const { access, subscription } = plan;
  const view = standing();
  // Approval has gone (suspended, or applying again), so the reports are off; a subscription isn't, until it's cancelled.
  if (status !== null && status !== "approved") {
    const paying = subscription !== null && ["active", "payment_failed"].includes(subscription.state);
    if (subscription?.state === "active") {
      view.pill = "Reports off";
      view.tone = "grey";
      view.headline = "You’re still paying for Pro";
    }
    view.lines.push(
      paying
        ? "Your host account isn’t approved right now, so the reports are off. Your subscription keeps going until you cancel it."
        : "Your host account isn’t approved right now, so the reports are off.",
    );
  }
  return view;

  function standing(): PlanView {
    if (access?.source === "complimentary") {
      const lines = ["It’s free: there’s nothing to pay or cancel, and you won’t be charged when it ends."];
      if (subscription?.state === "active" && subscription.renewsAt) {
        lines.splice(0, 1, `You also pay for Pro. It renews on ${dayOf(subscription.renewsAt)} at ${PRO_PRICE} unless you cancel.`);
      } else if (subscription?.state === "cancelling" && subscription.endsAt) {
        lines.splice(0, 1, `The Pro you paid for is cancelled and ends on ${dayOf(subscription.endsAt)}. You won’t be charged again.`);
      } else if (subscription?.state === "payment_failed") {
        lines.splice(0, 1, "You also have a paid subscription, and its last payment didn’t go through. Update your card or cancel it.");
      }
      return {
        pill: "Free access",
        tone: "green",
        headline: access.until ? `You have Pro free until ${dayOf(access.until)}` : "You have Pro free",
        lines,
      };
    }
    switch (subscription?.state) {
      case "active":
        return {
          pill: "On",
          tone: "green",
          headline: "You have Pro",
          lines: [
            subscription.renewsAt
              ? `${PRO_PRICE}. Renews on ${dayOf(subscription.renewsAt)}.`
              : `${PRO_PRICE}. Renews every month.`,
          ],
        };
      case "cancelling":
        return {
          pill: "Cancelled",
          tone: "yellow",
          headline: subscription.endsAt ? `You have Pro until ${dayOf(subscription.endsAt)}` : "Your Pro is cancelled",
          lines: ["You’ve cancelled, so you won’t be charged again."],
        };
      case "payment_failed": {
        const running = subscription.endsAt !== null && Date.parse(subscription.endsAt) > now;
        return {
          pill: "Payment failed",
          tone: "red",
          headline: running && subscription.endsAt ? `You have Pro until ${dayOf(subscription.endsAt)}` : "Pro is off",
          lines: [
            running
              ? "Your last payment didn’t go through. Update your card before then to keep Pro."
              : "Your last payment didn’t go through. Update your card to turn Pro back on, or cancel.",
          ],
        };
      }
      case "incomplete":
        return {
          pill: "Not started",
          tone: "grey",
          headline: "Your first payment wasn’t finished",
          lines: ["Pro starts once a payment goes through."],
        };
      case "ended":
        return {
          pill: "Ended",
          tone: "grey",
          headline: subscription.endsAt ? `Your Pro ended on ${dayOf(subscription.endsAt)}` : "Your Pro has ended",
          lines: ["Everything on Free still works. If you were charged after that day, check Manage billing."],
        };
      default:
        return plan.plan === "pro"
          ? { pill: "On", tone: "green", headline: "You have Pro", lines: [] }
          : { pill: "Free", tone: "grey", headline: "You’re on Free", lines: ["Everything you have now stays free. Pro adds more reports."] };
    }
  }
}

/**
 * Back from paying, but Stripe hasn't told us yet: any subscription we know of
 * is an old one that gives no Pro. An active one is news enough, even when it
 * gives nothing because the host was suspended meanwhile.
 */
export function awaitingPayment(plan: HostPlan): boolean {
  return plan.access?.source !== "subscription" && plan.subscription?.state !== "active";
}

/** Why Stripe's page couldn't be opened. The API's own words are kept where it knows more: a subscription they still have, a wait (429). */
export function billingErrorText(err: unknown): string {
  if (err instanceof SessionExpiredError) return "Your session has expired. Sign in again to continue.";
  if (err instanceof ApiError) {
    switch (err.body?.code) {
      case "billing_off":
        return "Pro isn’t on sale right now.";
      case "already_subscribed":
        return err.message;
      case "has_free_access":
        return "You have Pro free right now, so there’s nothing to pay.";
      case "no_billing_account":
        return "There’s no subscription to manage.";
      case "billing_unavailable":
        return "We couldn’t reach Stripe. Nothing was charged. Try again in a few minutes.";
    }
    if (err.status === 429 || err.status === 403) return err.message;
  }
  return "That didn’t work, and nothing was charged. Try again.";
}
