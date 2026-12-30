"use client";

import { usePathname } from "next/navigation";
import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import {
  GOOGLE_TAG_SCRIPT,
  googleTagActive,
  googleTagMayLoadForOrder,
  isGoogleTagPath,
  notePageForGoogleTag,
  PURCHASE_PATH,
  startGoogleTag,
} from "@/lib/google-tag";
import { orderIdInUrl } from "@/lib/order-fingerprint";

/**
 * The page this document was first loaded at. The payment page (/checkout/pay) has its own Content Security
 * Policy (proxy.ts, lib/csp.ts), which stays with the document after an in-app navigation, and Google isn't in
 * it: a document that started there never loads the tag.
 */
const firstPath = typeof window === "undefined" ? "" : window.location.pathname;

interface Loading {
  strategy: "afterInteractive" | "lazyOnload";
  nonce?: string;
}

/**
 * Google Tag Manager (lib/google-tag.ts), rendered by app/layout.tsx only when a container id is configured
 * for this build. It loads the first time a page that may have it is open (isGoogleTagPath, or the order page
 * for the tab that just paid), then stays for the rest of the visit, as a script can't be taken back: later
 * pages that may not have it get no page view, and the address Google's tags would see is only the page's
 * section (googleTagPageLocation).
 *
 * Late, for phone speed: `lazyOnload` (when the browser is idle after the page's own resources), except on the
 * order page, where the sale is reported: `afterInteractive` there, so a buyer who closes the page soon after
 * "You're in" is still counted.
 */
export default function GoogleTagManager({ containerId }: { containerId: string }) {
  const pathname = usePathname();
  const [loading, setLoading] = useState<Loading | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!pathname || firstPath.startsWith("/checkout/pay") || !googleTagActive()) return;
    const allowed =
      isGoogleTagPath(pathname) ||
      (pathname === PURCHASE_PATH && googleTagMayLoadForOrder(orderIdInUrl(window.location.href)));
    if (!allowed && !started.current) return;
    notePageForGoogleTag(window.location.href, pathname, allowed);
    if (!allowed || started.current) return;
    started.current = true;
    startGoogleTag();
    // Next puts a nonce on its own scripts where a page has a nonce-based policy: the tag gets the same one.
    const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce || undefined;
    setLoading({ strategy: pathname === PURCHASE_PATH ? "afterInteractive" : "lazyOnload", nonce });
  }, [pathname]);

  if (!loading) return null;
  return (
    <Script
      id="google-tag-manager"
      src={`${GOOGLE_TAG_SCRIPT}?id=${encodeURIComponent(containerId)}`}
      strategy={loading.strategy}
      nonce={loading.nonce}
    />
  );
}
