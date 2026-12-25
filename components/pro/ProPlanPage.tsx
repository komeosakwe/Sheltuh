"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import NotFoundMessage from "@/components/NotFoundMessage";
import { DashButton, DashButtonLink } from "@/components/dashboard/ui/DashButton";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import { ButtonLink } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { EmptyState, Notice } from "@/components/ui/Section";
import type { HostPlan, OrganiserStatus } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { hasPlanToShow, useHostPlan } from "@/lib/auth/useHostPlan";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { monthlyPrice } from "@/lib/plans";
import { withNext } from "@/lib/safe-next-path";
import { awaitingPayment, COMPARE_HREF, describePlan, PRO_HREF, PRO_REPORTS, type BillingProblem } from "./pro-copy";
import { useStripePage } from "./useStripePage";

/** Back from paying: ask every 2 seconds, this many times, whether Stripe has told us. */
const CONFIRM_EVERY_MS = 2000;
const CONFIRM_TRIES = 15;

/**
 * /dashboard/pro: the host's plan, getting Pro, and managing or cancelling it
 * on Stripe's page. For any host with something to show, suspended ones
 * included (they have to be able to cancel). With nothing to show it's the
 * "not here" page, so it gives nothing away while Pro isn't on sale.
 */
export default function ProPlanPage() {
  const auth = useAuth();
  const { loading, organiser, error } = useOrganiser();
  const returned = useSearchParams().get("checkout");
  // What Stripe sent them back with, kept once it's taken out of the address (below).
  const [checkout] = useState(returned);
  // Their organiser record failing to load doesn't stand between them and Manage billing.
  const known = organiser !== null || error !== null;
  const { status, plan, refetch, recheck } = useHostPlan(known);
  // Here rather than with the plan: why Stripe's page didn't open is still said when the answer leaves no plan to show.
  const stripe = useStripePage(auth.getAccessToken, () => void recheck());

  if (!auth.configured) {
    return (
      <Frame>
        <p role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
          Accounts aren&rsquo;t configured in this environment yet.
        </p>
      </Frame>
    );
  }
  if (auth.status === "signed-out") {
    return (
      <EmptyState
        headingLevel={1}
        title="Sign in to see your plan"
        action={
          <ButtonLink size="lg" href={withNext("/login", checkout === "done" ? `${PRO_HREF}?checkout=done` : PRO_HREF)}>
            Sign in
          </ButtonLink>
        }
      />
    );
  }
  if (auth.status === "loading" || loading || status === "loading") {
    return (
      <Frame>
        <LoadingState text="Loading your plan…" />
      </Frame>
    );
  }
  if (status === "failed") {
    return (
      <Frame>
        <div className="flex flex-col items-start gap-3">
          <Notice tone="danger" role="alert">
            Couldn&rsquo;t load your plan. If it keeps happening, email{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-4">
              {SUPPORT_EMAIL}
            </a>
            .
          </Notice>
          <DashButton variant="outline" className="min-h-11" onClick={() => void refetch()}>
            Try again
          </DashButton>
        </div>
      </Frame>
    );
  }
  if (!hasPlanToShow(plan)) {
    return stripe.problem ? (
      <Frame>
        <Problem problem={stripe.problem} />
      </Frame>
    ) : (
      <NotFoundMessage />
    );
  }
  return <PlanDetails plan={plan} organiserStatus={organiser?.status ?? null} checkout={checkout} recheck={recheck} stripe={stripe} />;
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="dash-h1 break-words">Pro</h1>
        <p className="dash-body-s text-muted md:dash-body-m">More reports on how your events sell.</p>
      </div>
      {children}
    </div>
  );
}

/** Why Stripe's page didn't open, with the way to cancel without it where that's what they came for. */
function Problem({ problem }: { problem: BillingProblem }) {
  return (
    <Notice tone="danger" role="alert">
      {problem.text}
      {problem.cancelByEmail && (
        <>
          {" "}
          To cancel now, email{" "}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-4">
            {SUPPORT_EMAIL}
          </a>
          .
        </>
      )}
    </Notice>
  );
}

const CARD_CLASS = "flex min-w-0 flex-col gap-4 rounded-card border border-surface-border bg-card p-6";

function PlanDetails({
  plan,
  organiserStatus,
  checkout,
  recheck,
  stripe,
}: {
  plan: HostPlan;
  organiserStatus: OrganiserStatus | null;
  checkout: string | null;
  /** Quiet: one failed check mustn't take the plan off the page. */
  recheck: () => Promise<void>;
  stripe: ReturnType<typeof useStripePage>;
}) {
  const [tries, setTries] = useState(0);
  const paid = checkout === "done";
  const awaiting = paid && awaitingPayment(plan);
  const waiting = awaiting && tries < CONFIRM_TRIES;
  /** Paid, and Stripe still hasn't told us: they must not be offered it again as if they hadn't. */
  const slow = awaiting && !waiting;
  const confirmed = paid && plan.subscription?.state === "active";

  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void recheck().finally(() => {
        if (!cancelled) setTries((n) => n + 1);
      });
    }, CONFIRM_EVERY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [waiting, tries, recheck]);

  // Dealt with: a reload or a bookmark shouldn't say it again.
  const settled = checkout !== null && !awaiting;
  useEffect(() => {
    if (settled) window.history.replaceState(null, "", PRO_HREF);
  }, [settled]);

  // Back on this page after cancelling or changing a card in another tab: what it says may have changed.
  const canManage = plan.billing.canManage;
  useEffect(() => {
    if (!canManage) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void recheck();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [canManage, recheck]);

  const view = describePlan(plan, organiserStatus);
  const reportsOn = plan.plan === "pro" && (organiserStatus === null || organiserStatus === "approved");
  const state = plan.subscription?.state;
  // A payment that failed is put right on Stripe's billing page, not by starting another subscription.
  const offer = plan.billing.available && !paid && state !== "payment_failed";
  /** With a subscription still there, seeing to that one comes before starting another. */
  const manageFirst = state === "payment_failed" || (offer && canManage && state !== "ended");

  const getPro = offer && (
    <DashButton
      variant={manageFirst ? "outline" : "dark"}
      className="min-h-11"
      busy={stripe.opening !== null}
      onClick={() => void stripe.open("checkout")}
    >
      {stripe.opening === "checkout" ? "Opening Stripe…" : "Get Pro"}
    </DashButton>
  );

  return (
    <Frame>
      {/* Always here, so each result is announced; empty, it takes no space. */}
      <div role="status" className="empty:sr-only">
        {confirmed && <Notice>Thanks. Pro is on.</Notice>}
        {waiting && <Notice>Thanks. We&rsquo;re waiting for Stripe to confirm your payment. This usually takes a few seconds.</Notice>}
        {slow && (
          <Notice>
            Stripe hasn&rsquo;t confirmed your payment yet. You don&rsquo;t need to pay again. If Pro still isn&rsquo;t on in an hour, email{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="underline underline-offset-4">
              {SUPPORT_EMAIL}
            </a>
            .
          </Notice>
        )}
        {checkout === "cancelled" && plan.plan !== "pro" && <Notice>You left before paying, so nothing was charged.</Notice>}
      </div>

      {!waiting && (
        <section aria-labelledby="plan-title" data-plan-card="" className={CARD_CLASS}>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="plan-title" className="dash-mono-s text-muted">
              Your plan
            </h2>
            <StatusPill tone={view.tone}>{view.pill}</StatusPill>
          </div>
          <div className="flex max-w-xl flex-col gap-2">
            <p className="dash-h3 break-words">{view.headline}</p>
            {view.lines.map((line) => (
              <p key={line} className="dash-body-s">
                {line}
              </p>
            ))}
          </div>
          {offer && (
            <p className="dash-body-s max-w-xl">
              <span className="font-semibold">Pro is {monthlyPrice(plan.billing.priceCents)}.</span> You pay on Stripe&rsquo;s page. It renews
              every month until you cancel, which you can do here at any time. If you cancel, you keep Pro until the end of the month
              you&rsquo;ve paid for.{" "}
              <Link
                href="/terms"
                className="underline underline-offset-4 hover:decoration-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
              >
                Terms of Use
              </Link>
            </p>
          )}
          {(offer || slow || canManage) && (
            <div className="flex flex-wrap gap-3">
              {!manageFirst && getPro}
              {slow && (
                <DashButton variant="dark" className="min-h-11" onClick={() => setTries(0)}>
                  Check again
                </DashButton>
              )}
              {canManage && (
                <DashButton
                  variant={manageFirst ? "dark" : "outline"}
                  className="min-h-11"
                  busy={stripe.opening !== null}
                  aria-describedby="manage-billing-hint"
                  onClick={() => void stripe.open("portal")}
                >
                  {stripe.opening === "portal" ? "Opening Stripe…" : "Manage billing"}
                </DashButton>
              )}
              {manageFirst && getPro}
            </div>
          )}
          {canManage && (
            <p id="manage-billing-hint" className="dash-tag text-muted">
              Cancel, change your card or see your invoices on Stripe. Changes can take a minute to show here.
            </p>
          )}
          {stripe.problem && <Problem problem={stripe.problem} />}
        </section>
      )}

      <section aria-labelledby="pro-has-title" className={CARD_CLASS}>
        <h2 id="pro-has-title" className="dash-h4">
          {reportsOn ? "What you have" : "What Pro adds"}
        </h2>
        <dl className="flex flex-col gap-3">
          {PRO_REPORTS.map((report) => (
            <div key={report.title} className="flex flex-col gap-1 border-t border-surface-border pt-3 sm:grid sm:grid-cols-[12rem_1fr] sm:gap-4">
              <dt className="dash-body-s font-semibold">{report.title}</dt>
              <dd className="dash-body-s text-muted">{report.body}</dd>
            </div>
          ))}
        </dl>
        {reportsOn && (
          <>
            <p className="dash-body-s">Open an event in Analytics to see its reports.</p>
            <div className="flex flex-wrap gap-3">
              <DashButtonLink variant="dark" className="min-h-11" href="/dashboard/analytics">
                Go to Analytics
              </DashButtonLink>
              <DashButtonLink variant="outline" className="min-h-11" href={COMPARE_HREF}>
                Compare events
              </DashButtonLink>
            </div>
          </>
        )}
      </section>
    </Frame>
  );
}
