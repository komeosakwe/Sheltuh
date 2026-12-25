"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { GetToken } from "@/lib/api/client";
import { openBillingPortal, startProCheckout } from "@/lib/api/pro";
import { billingProblem, type BillingProblem, type StripePage } from "./pro-copy";

/** Stripe's page still hasn't replaced this one (a slow or blocked connection): the buttons can be pressed again. */
const LEAVING_MS = 10_000;

/**
 * Sends the browser to Stripe: to subscribe, or to manage the subscription.
 * `opening` stays set while the page changes, so neither button can be pressed
 * twice, and is cleared if it hasn't changed after a while, or if the browser
 * brings this page back as it was left (Back from Stripe). `onRefused`: the
 * API said no, so the plan shown may be out of date.
 */
export function useStripePage(getToken: GetToken, onRefused: () => void) {
  const [opening, setOpening] = useState<StripePage | null>(null);
  const [problem, setProblem] = useState<BillingProblem | null>(null);
  const leaving = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const stay = useCallback(() => {
    clearTimeout(leaving.current);
    setOpening(null);
  }, []);

  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) stay();
    };
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("pageshow", onShow);
      clearTimeout(leaving.current);
    };
  }, [stay]);

  async function open(page: StripePage) {
    if (opening) return;
    setProblem(null);
    setOpening(page);
    try {
      const { url } = await (page === "checkout" ? startProCheckout(getToken) : openBillingPortal(getToken));
      window.location.assign(url);
      leaving.current = setTimeout(stay, LEAVING_MS);
    } catch (err) {
      stay();
      setProblem(billingProblem(err, page));
      onRefused();
    }
  }

  return { opening, problem, open };
}
