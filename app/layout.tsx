import type { Metadata, Viewport } from "next";
import { Suspense, type CSSProperties } from "react";
import AccountLoadFailed from "@/components/auth/AccountLoadFailed";
import PointerFocus from "@/components/a11y/PointerFocus";
import AnalyticsIdentity from "@/components/analytics/AnalyticsIdentity";
import AnalyticsPageviews from "@/components/analytics/AnalyticsPageviews";
import GoogleTagManager from "@/components/analytics/GoogleTagManager";
import VercelAnalytics from "@/components/analytics/VercelAnalytics";
import { AdminSummaryProvider } from "@/components/admin/AdminSummaryProvider";
import { ClipViewerProvider } from "@/components/events/ClipViewer";
import Footer from "@/components/Footer";
import { FavouritesProvider } from "@/components/favourites/FavouritesProvider";
import { UnreadProvider } from "@/components/messages/UnreadProvider";
import Nav from "@/components/Nav";
import { NavAccountProvider } from "@/components/nav/useNavAccount";
import { HideOnSwipe, SiteMain } from "@/components/SiteFrame";
import ServiceWorkerRegistration from "@/components/pwa/ServiceWorkerRegistration";
import RouteProgress from "@/components/RouteProgress";
import ThemeSync from "@/components/theme/ThemeSync";
import { isApiConfigured } from "@/lib/api/client";
import { AuthProvider } from "@/lib/auth/AuthContext";
import { APP_THEME_COLOR } from "@/lib/pwa/theme";
import { THEME_INIT_SCRIPT } from "@/lib/theme";
import SkipLink from "@/components/SkipLink";
import { isVercelAnalyticsEnabled } from "@/lib/vercel-analytics";
import { configuredGoogleTagId } from "@/lib/google-tag";
import { bootzy, instrument, plexMono } from "./fonts";
import "./globals.css";

/**
 * The production origin, so the OG image (app/opengraph-image.tsx) and other
 * URL-based metadata resolve to absolute URLs. NEXT_PUBLIC_SITE_URL is the
 * same variable checkout uses for its return URLs; without it (or if it isn't
 * a valid URL) Next falls back to its own default.
 */
function siteOrigin(): URL | undefined {
  const value = process.env.NEXT_PUBLIC_SITE_URL;
  if (!value) return undefined;
  try {
    return new URL(value);
  } catch {
    return undefined;
  }
}

export const metadata: Metadata = {
  metadataBase: siteOrigin(),
  title: "Sheltüh — Creative events across Australia",
  description: isApiConfigured
    ? "Sheltüh is a curated guide to fashion, art, music, pop-ups and third spaces across Australia — find what's on and get tickets."
    : "Sheltüh is a curated guide to fashion, art, music, pop-ups and third spaces across Australia. Local prototype with sample data — no real tickets are sold yet.",
  applicationName: "Sheltüh",
  // Home-screen app on iOS (the manifest is app/manifest.ts). "black": a black status bar with
  // white text, running into the black header (both themes); see docs/pwa.md.
  appleWebApp: { title: "Sheltüh", statusBarStyle: "black" },
  // No phone-made links (owner, 27 Nov 2026: the event page's declutter, S3): iOS Safari otherwise turns addresses,
  // phone numbers and emails it finds in text into its own unlabelled links (a dotted underline), a second maps link
  // beside our own directions link. Our own links stay the only links.
  formatDetection: { telephone: false, address: false, email: false },
  // Site ownership check for Ticketmaster's affiliate programme (run on impact.com):
  // a public token, safe in the page.
  other: { "impact-site-verification": "95a574c6-fd1e-4531-b8e2-4b86a313eba5" },
};

// viewport-fit=cover hands the notch and home-indicator areas to the page, so
// fixed and sticky edges pad with env(safe-area-inset-*) (0 on desktop).
// Child layouts merge field by field (app/(account)/messages/layout.tsx adds interactiveWidget).
export const viewport: Viewport = {
  themeColor: APP_THEME_COLOR,
  viewportFit: "cover",
};

/** See the <html> below. */
const ROOT_TRANSITION: CSSProperties = { viewTransitionName: "root" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  const googleTagId = configuredGoogleTagId();
  return (
    // data-scroll-behavior: Next 16 turns the CSS smooth scroll off during route
    // changes, so page navigations still jump to the top instantly.
    // suppressHydrationWarning: the theme script sets data-theme="dark" on <html>
    // before hydration (the server always renders Light: no attribute).
    <html
      lang="en-AU"
      data-scroll-behavior="smooth"
      className={`${bootzy.variable} ${instrument.variable} ${plexMono.variable} h-full`}
      // The page itself takes part in a view transition (the browser's own default for the root, set here so React
      // keeps it): "card to event page" slides it in (components/events/EventPageTransition.tsx; app/globals.css).
      style={ROOT_TRANSITION}
      suppressHydrationWarning
    >
      <head>
        {/* Inline and synchronous, the first child here (React hoists the charset, viewport,
            stylesheet and metadata above it), so a stored Dark is on before <body> is parsed and
            painted (docs/design/theme-white-dark.md §5.4; Next's "Preventing flash" guide). */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground antialiased">
        <SkipLink />
        <PointerFocus />
        <AuthProvider>
          <AnalyticsIdentity />
          <UnreadProvider>
            {/* Admin counts for the nav's Admin badge and the admin pages; fetched for admins only. */}
            <AdminSummaryProvider>
              <FavouritesProvider>
                {/* The page's one event-clip viewer (docs/design/event-clips.md §5.2), for every EventCard. */}
                <ClipViewerProvider>
                  {/* The signed-in account, loaded once for the header and the account area's shell. */}
                  <NavAccountProvider>
                    <HideOnSwipe>
                      <Nav />
                    </HideOnSwipe>
                    {/* Only when a stored session couldn't be restored (sign-in's code didn't download). */}
                    <AccountLoadFailed />
                    {/* useSearchParams needs a Suspense boundary to keep pages static. */}
                    <Suspense fallback={null}>
                      <RouteProgress />
                    </Suspense>
                    <SiteMain>{children}</SiteMain>
                    <HideOnSwipe>
                      <Footer />
                    </HideOnSwipe>
                  </NavAccountProvider>
                </ClipViewerProvider>
              </FavouritesProvider>
            </AdminSummaryProvider>
          </UnreadProvider>
        </AuthProvider>
        {/* Usage analytics: each does nothing unless switched on (lib/analytics.ts, lib/vercel-analytics.ts). */}
        <AnalyticsPageviews />
        {isVercelAnalyticsEnabled(
            { VERCEL: process.env.VERCEL, NEXT_PUBLIC_VERCEL_ANALYTICS: process.env.NEXT_PUBLIC_VERCEL_ANALYTICS },
            isApiConfigured,
          ) && <VercelAnalytics />}
        {/* Google Tag Manager: only with NEXT_PUBLIC_GTM_ID on a production build, public pages only (lib/google-tag.ts). */}
        {googleTagId && <GoogleTagManager containerId={googleTagId} />}
        <ServiceWorkerRegistration />
        <ThemeSync />
      </body>
    </html>
  );
}
