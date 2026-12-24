"use client";

import { useEffect, useState } from "react";
import type { GetToken } from "@/lib/api/client";
import { openBillingPortal, startProCheckout } from "@/lib/api/pro";
import { billingErrorText } from "./pro-copy";

export type StripePage = "checkout" | "portal";

/**
 * Sends the browser to Stripe: to subscribe, or to manage the subscription.
 * `opening` stays set while the page changes, so neither button can be pressed
 * twice, and is cleared if the browser brings this page back as it was left
 * (Back from Stripe). `onRefused`: the API said no, so the plan shown may be out of date.
 */
export function useStripePage(getToken: GetToken, onRefused: () => void) {
  const [opening, setOpening] = useState<StripePage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setOpening(null);
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  async function open(page: StripePage) {
    if (opening) return;
    setError(null);
    setOpening(page);
    try {
      const { url } = await (page === "checkout" ? startProCheckout(getToken) : openBillingPortal(getToken));
      window.location.assign(url);
    } catch (err) {
      setOpening(null);
      setError(billingErrorText(err));
      onRefused();
    }
  }

  return { opening, error, open };
}
