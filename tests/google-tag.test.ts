// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkoutPayCsp } from "@/lib/csp";
import {
  beginCheckoutEvent,
  GOOGLE_TAG_ID,
  googleTagCheckoutStarted,
  googleTagId,
  googleTagMayLoadForOrder,
  googleTagOrganiserApplicationSubmitted,
  googleTagOrganiserCtaClick,
  googleTagPageLocation,
  isGoogleTagPath,
  purchaseEvent,
  reportGooglePurchase,
  transactionIdFor,
} from "@/lib/google-tag";
import { nextConfig } from "../next.config";

/** Google Tag Manager (lib/google-tag.ts): off unless configured, public pages only, a sale with nothing personal in it, once. */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));

const ORDER_ID = `ord_${"5a4e".repeat(8)}`;
const PAID = {
  status: "paid" as const,
  reference: "#7C1F2E0A",
  eventTitle: "Neon Static",
  eventSlug: "neon-static",
  buyerName: "Alex Doe",
  email: "alex@example.com",
  maskedEmail: "a***@example.com",
  subtotalCents: 3000,
  buyerFeeCents: 230,
  supportCents: 100,
  totalCents: 3330,
  tickets: [
    { ticketCode: "7KQM-2HXD", ticketTypeName: "General admission", checkedInAt: null },
    { ticketCode: "A2B3-C4D5", ticketTypeName: "General admission", checkedInAt: null },
  ],
};

type DataLayerWindow = Window & { dataLayer?: unknown[] };
const layer = () => (window as DataLayerWindow).dataLayer ?? [];
const events = (name: string) => layer().filter((m) => (m as { event?: string }).event === name);

describe("googleTagId: off unless configured", () => {
  it("needs a valid id and live mode", () => {
    expect(googleTagId({ NEXT_PUBLIC_GTM_ID: "GTM-TEST123" }, true)).toBe("GTM-TEST123");
    expect(googleTagId({ NEXT_PUBLIC_GTM_ID: " GTM-TEST123 " }, true)).toBe("GTM-TEST123");
    expect(googleTagId({ NEXT_PUBLIC_GTM_ID: "GTM-TEST123" }, false)).toBeNull();
    expect(googleTagId({}, true)).toBeNull();
    expect(googleTagId({ NEXT_PUBLIC_GTM_ID: "" }, true)).toBeNull();
    for (const bad of ["G-ABC123", "AW-123", "gtm-abc", "GTM-", "GTM-AB C", "GTM-ABC'+alert(1)+'", "GTM-ABC&l=x"]) {
      expect(GOOGLE_TAG_ID.test(bad)).toBe(false);
      expect(googleTagId({ NEXT_PUBLIC_GTM_ID: bad }, true)).toBeNull();
    }
  });

  it("never on a Vercel preview or development deployment", () => {
    const id = { NEXT_PUBLIC_GTM_ID: "GTM-TEST123" };
    expect(googleTagId({ ...id, VERCEL_ENV: "production" }, true)).toBe("GTM-TEST123");
    expect(googleTagId({ ...id, VERCEL_ENV: "preview" }, true)).toBeNull();
    expect(googleTagId({ ...id, VERCEL_ENV: "development" }, true)).toBeNull();
    expect(googleTagId({ ...id, NEXT_PUBLIC_VERCEL_ENV: "preview" }, true)).toBeNull();
  });
});

describe("isGoogleTagPath: public pages only", () => {
  it.each([
    "/",
    "/events",
    "/events/neon-static",
    "/events/neon-static/",
    "/events/neon-static/seats",
    "/events/neon-static/share",
    "/search",
    "/map",
    "/swipe",
    "/community",
    "/about",
    "/help",
    "/pricing",
    "/privacy",
    "/terms",
    "/purchase-terms",
    "/refunds",
    "/organisers",
    "/organisers/",
    "/organisers/apply",
    "/organisers/org-123",
    // The Australia pages (lib/listing-pages.ts): fixed addresses, nothing personal in them.
    "/fashion",
    "/art",
    "/live-music",
    "/pop-ups",
    "/third-spaces",
    "/free",
    "/free/",
  ])("loads on %s", (path) => expect(isGoogleTagPath(path)).toBe(true));

  it.each([
    "/admin",
    "/admin/sales/connected",
    "/dashboard",
    "/dashboard/events/evt-1/check-in",
    "/account",
    "/messages",
    "/messages/abc",
    "/profile",
    "/saved",
    "/tickets",
    "/tickets/received/abc",
    "/tickets/accept",
    "/auth/callback",
    "/login",
    "/signup",
    "/forgot-password",
    "/verify",
    "/signed-in",
    "/invite",
    "/waitlist/confirm",
    "/waitlist/leave",
    "/holder-messages/stop",
    "/following",
    "/following/unsubscribe",
    "/organisers/join",
    "/organisers/submit",
    "/members/abc",
    "/checkout/pay",
    "/checkout/confirm",
    "/checkout/cancelled",
    "/checkout/success",
    "/events/neon-static/story-card",
    "/somewhere-new",
    // Only the exact pages: nothing under them, and not the old addresses (they redirect).
    "/art/anything",
    "/free/abc",
    "/whats-on",
    "/whats-on/art",
  ])("never on %s", (path) => expect(isGoogleTagPath(path)).toBe(false));
});

describe("googleTagPageLocation: what Google sees of the address", () => {
  it("keeps campaign tags and ad click ids, drops everything else", () => {
    expect(
      googleTagPageLocation("https://sheltuh.com.au/search?q=jazz&near=Fitzroy&utm_source=google&gclid=Cj0KCQ_abc-123&email=a@b.c"),
    ).toBe("https://sheltuh.com.au/search?utm_source=google&gclid=Cj0KCQ_abc-123");
  });

  it("never carries the order id from the order page", () => {
    const location = googleTagPageLocation(`https://sheltuh.com.au/checkout/success?session_id=${ORDER_ID}&send=2#x`);
    expect(location).toBe("https://sheltuh.com.au/checkout/success");
  });

  it("is only the section for a page that doesn't load the tag", () => {
    expect(googleTagPageLocation("https://sheltuh.com.au/tickets/received/abc?token=t")).toBe("https://sheltuh.com.au/tickets");
    expect(googleTagPageLocation("https://sheltuh.com.au/admin/sales/connected?code=x")).toBe("https://sheltuh.com.au/admin");
  });

  it("drops an ad click id that isn't one", () => {
    expect(googleTagPageLocation("https://sheltuh.com.au/?gclid=a%20b%3Cscript")).toBe("https://sheltuh.com.au/");
  });
});

describe("purchaseEvent", () => {
  it("is GA4's purchase in AUD from the server's total, with an opaque id and nothing personal", () => {
    const event = purchaseEvent(ORDER_ID, PAID);
    expect(event).toEqual({
      event: "purchase",
      ecommerce: {
        transaction_id: transactionIdFor(ORDER_ID),
        value: 33.3,
        currency: "AUD",
        items: [{ item_id: "neon-static", item_name: "Neon Static", quantity: 2 }],
      },
    });
    const text = JSON.stringify(event);
    for (const secret of [ORDER_ID, "5a4e", "7C1F2E0A", "7KQM-2HXD", "A2B3-C4D5", "Alex", "alex@example.com", "a***"]) {
      expect(text).not.toContain(secret);
    }
    expect(transactionIdFor(ORDER_ID)).toMatch(/^[0-9a-f]{32}$/);
    expect(transactionIdFor(ORDER_ID)).toBe(transactionIdFor(ORDER_ID));
    expect(transactionIdFor(ORDER_ID)).not.toBe(transactionIdFor(`${ORDER_ID}x`));
  });

  it("is null for a free order, or one that isn't paid", () => {
    expect(purchaseEvent(ORDER_ID, { ...PAID, totalCents: 0 })).toBeNull();
    expect(purchaseEvent(ORDER_ID, { ...PAID, status: "refunded" })).toBeNull();
    expect(purchaseEvent(ORDER_ID, { ...PAID, status: "oversold_refund_required" })).toBeNull();
    expect(purchaseEvent(ORDER_ID, { ...PAID, tickets: [] })).toBeNull();
  });

  it("begin_checkout carries the event and quantity only", () => {
    expect(beginCheckoutEvent({ slug: "neon-static", title: "Neon Static" }, 3)).toEqual({
      event: "begin_checkout",
      ecommerce: { currency: "AUD", items: [{ item_id: "neon-static", item_name: "Neon Static", quantity: 3 }] },
    });
  });
});

describe("in the browser", () => {
  const checkout = { url: `/checkout/pay?order=${ORDER_ID}`, orderId: ORDER_ID };
  const event = { slug: "neon-static", title: "Neon Static" };

  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_GTM_ID", "GTM-TEST123");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    sessionStorage.clear();
    delete (window as DataLayerWindow).dataLayer;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("pushes purchase once for the tab that started the checkout, never again on reload", () => {
    googleTagCheckoutStarted(checkout, event, 2, false);
    expect(events("begin_checkout")).toHaveLength(1);
    expect(googleTagMayLoadForOrder(ORDER_ID)).toBe(true);
    // Nothing about the order id is kept in storage.
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(ORDER_ID);

    expect(reportGooglePurchase(ORDER_ID, PAID)).toBe(true);
    expect(reportGooglePurchase(ORDER_ID, PAID)).toBe(false);
    expect(events("purchase")).toHaveLength(1);
    // GA4's advice: clear the previous ecommerce object first.
    const index = layer().findIndex((m) => (m as { event?: string }).event === "purchase");
    expect(layer()[index - 1]).toEqual({ ecommerce: null });

    // A reload: the page's memory is gone, sessionStorage isn't.
    delete (window as DataLayerWindow).dataLayer;
    expect(reportGooglePurchase(ORDER_ID, PAID)).toBe(false);
    expect(events("purchase")).toHaveLength(0);
    // Still allowed to load on that order's page (its sale was reported from this tab).
    expect(googleTagMayLoadForOrder(ORDER_ID)).toBe(true);
  });

  it("never pushes for an order page opened without this tab's checkout (the email's link, another device)", () => {
    expect(reportGooglePurchase(ORDER_ID, PAID)).toBe(false);
    expect(googleTagMayLoadForOrder(ORDER_ID)).toBe(false);
    expect(layer()).toEqual([]);
  });

  it("never pushes for a free order, and doesn't note it", () => {
    googleTagCheckoutStarted(checkout, event, 1, true);
    expect(googleTagMayLoadForOrder(ORDER_ID)).toBe(false);
    expect(reportGooglePurchase(ORDER_ID, { ...PAID, totalCents: 0 })).toBe(false);
    expect(events("purchase")).toHaveLength(0);
  });

  it("never pushes for an order that isn't paid yet", () => {
    googleTagCheckoutStarted(checkout, event, 2, false);
    expect(reportGooglePurchase(ORDER_ID, { ...PAID, status: "refunded" })).toBe(false);
    // Once it is paid, it still can.
    expect(reportGooglePurchase(ORDER_ID, PAID)).toBe(true);
  });

  it("does nothing unless configured", () => {
    vi.stubEnv("NEXT_PUBLIC_GTM_ID", "");
    googleTagCheckoutStarted(checkout, event, 2, false);
    expect(reportGooglePurchase(ORDER_ID, PAID)).toBe(false);
    expect((window as DataLayerWindow).dataLayer).toBeUndefined();
  });

  it("does nothing on a Vercel preview", () => {
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "preview");
    googleTagCheckoutStarted(checkout, event, 2, false);
    expect((window as DataLayerWindow).dataLayer).toBeUndefined();
  });

  it("does nothing for a browser that sends Global Privacy Control", () => {
    vi.stubGlobal("navigator", { ...navigator, globalPrivacyControl: true });
    googleTagCheckoutStarted(checkout, event, 2, false);
    expect(reportGooglePurchase(ORDER_ID, PAID)).toBe(false);
    googleTagOrganiserCtaClick("hero");
    googleTagOrganiserApplicationSubmitted(false);
    expect((window as DataLayerWindow).dataLayer).toBeUndefined();
  });

  it("the For organisers funnel: which button, and that an application went in, with nothing about who", () => {
    googleTagOrganiserCtaClick("hero");
    googleTagOrganiserCtaClick("end");
    googleTagOrganiserApplicationSubmitted(false);
    googleTagOrganiserApplicationSubmitted(true);
    expect(layer()).toEqual([
      { event: "organiser_cta_click", cta_location: "hero" },
      { event: "organiser_cta_click", cta_location: "end" },
      { event: "organiser_application_submitted", resubmitted: false },
      { event: "organiser_application_submitted", resubmitted: true },
    ]);
  });

  it("the For organisers funnel pushes nothing unless configured", () => {
    vi.stubEnv("NEXT_PUBLIC_GTM_ID", "");
    googleTagOrganiserCtaClick("hero");
    googleTagOrganiserApplicationSubmitted(false);
    expect((window as DataLayerWindow).dataLayer).toBeUndefined();
  });
});

describe("Content Security Policy", () => {
  const GOOGLE = /googletagmanager|google-analytics|googleadservices|doubleclick|www\.google\.com/;

  it("the payment page's policy doesn't allow Google (the tag never loads in a document that started there)", () => {
    const policy = checkoutPayCsp({ nonce: "bm9uY2U=", themeScriptHash: "'sha256-x'", isDev: false });
    expect(policy).not.toMatch(GOOGLE);
  });

  it("every other page's policy is only frame-ancestors, so it doesn't block the tag", async () => {
    const rules = await nextConfig.headers!();
    const siteWide = rules.find((rule) => rule.source === "/:path*");
    const csp = siteWide?.headers.find((header) => header.key === "Content-Security-Policy");
    expect(csp?.value).toBe("frame-ancestors 'none'");
  });
});
