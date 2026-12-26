"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { connectStripeOnboarding, refreshStripeConnectStatus } from "@/lib/api/organisers";
import { useAuth } from "@/lib/auth/AuthContext";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { LoadingState } from "@/components/ui/ProgressLoader";
import PayoutsEarnings from "./PayoutsEarnings";
import { usePayoutAccount } from "./usePayoutAccount";

export default function PayoutsPanel() {
  const auth = useAuth();
  const getToken = auth.getAccessToken;
  const { loading, organiser, error, refetch } = useOrganiser();
  const searchParams = useSearchParams();
  const returnedFromStripe = searchParams.get("connected") === "1" || searchParams.get("refresh") === "1";
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const hasSynced = useRef(false);
  const bank = usePayoutAccount(Boolean(organiser?.payoutsEnabled) && organiser?.status === "approved", getToken);

  // Landing back here from Stripe's hosted onboarding — sync the real
  // account status once rather than trusting the URL flag on its own.
  useEffect(() => {
    if (!returnedFromStripe || hasSynced.current || auth.status !== "signed-in") return;
    hasSynced.current = true;
    let cancelled = false;
    setSyncing(true);
    refreshStripeConnectStatus(getToken)
      .then(() => {
        if (!cancelled) refetch();
      })
      .catch(() => {
        // Best-effort — the organiser can still see their real status
        // below once GET /organisers/me itself reflects it later.
      })
      .finally(() => {
        if (!cancelled) setSyncing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [returnedFromStripe, auth.status, getToken, refetch]);

  if (loading) return <LoadingState text="Loading…" />;
  if (error) {
    return (
      <p role="alert" className="text-sm text-danger error-icon">
        {error}
      </p>
    );
  }
  if (!organiser || organiser.status !== "approved") {
    return <p className="text-sm text-muted">Payouts open once your application is approved.</p>;
  }

  const enabled = Boolean(organiser.payoutsEnabled);

  async function handleConnect() {
    setActionError(null);
    setConnecting(true);
    try {
      const result = await connectStripeOnboarding(getToken);
      window.location.href = result.url;
      // Deliberately no setConnecting(false) — the page is navigating away.
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Couldn't start Stripe onboarding.");
      setConnecting(false);
    }
  }

  const status = (
    <>
      {syncing && <p className="dash-body-s">Checking your Stripe status&hellip;</p>}
      {actionError && (
        <p role="alert" className="dash-body-s text-danger error-icon">
          {actionError}
        </p>
      )}
    </>
  );

  // Payouts on: the frame's white row inside the Next payout card (807:11867 "CommBank •••• 2210 · Change"): the bank
  // Stripe pays (its name and last 4 digits), or the Stripe account while that isn't known. Change opens Stripe's own
  // update flow.
  const account = enabled ? (
    <div className="flex flex-col gap-2 pt-2">
      <div data-payouts-account="" className="flex items-center justify-between gap-4 rounded-control bg-card p-4 text-foreground">
        <h3 data-payouts-bank="" className="dash-body-s min-w-0 font-medium break-words">
          {bank ?? (
            <>
              Stripe account <span className="font-normal text-muted">· Connected</span>
            </>
          )}
        </h3>
        <button
          type="button"
          onClick={handleConnect}
          disabled={connecting}
          aria-label={connecting ? "Redirecting to Stripe…" : "Change payout details"}
          className="dash-body-s shrink-0 font-medium underline underline-offset-2 hover:decoration-2 disabled:opacity-60 pointer-coarse:min-h-11"
        >
          {connecting ? "Redirecting…" : "Change"}
        </button>
      </div>
      {status}
    </div>
  ) : undefined;

  return (
    <>
      {!enabled && (
        // Not set up yet (no frame draws it): the account row as its own card, with the way to connect.
        <div data-payouts-account="" className="flex flex-col items-start gap-3 rounded-card border border-surface-border bg-card p-6">
          <h2 className="dash-label">Stripe account</h2>
          <p className="dash-body-s text-muted">Not set up. Needed before you sell paid tickets.</p>
          {status}
          <button type="button" onClick={handleConnect} disabled={connecting} className="btn btn-signal min-h-11 w-fit">
            {connecting ? "Redirecting to Stripe…" : "Connect with Stripe"}
          </button>
        </div>
      )}
      <PayoutsEarnings account={account} payoutsEnabled={enabled} />
    </>
  );
}
