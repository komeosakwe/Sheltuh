// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { googleTagCheckoutStarted } from "@/lib/google-tag";

/** components/analytics/GoogleTagManager.tsx: which pages load GTM, and how late. next/script is a stand-in. */

vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
vi.mock("next/script", () => ({
  default: (props: { src: string; strategy: string; nonce?: string }) => (
    <span data-testid="gtm" data-src={props.src} data-strategy={props.strategy} />
  ),
}));

const ORDER_ID = `ord_${"5a4e".repeat(8)}`;
type DataLayerWindow = Window & { dataLayer?: unknown[] };

async function renderAt(path: string, search = "") {
  pathname = path;
  window.history.replaceState(null, "", `${path}${search}`);
  const { default: GoogleTagManager } = await import("@/components/analytics/GoogleTagManager");
  return render(<GoogleTagManager containerId="GTM-TEST123" />);
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_GTM_ID", "GTM-TEST123");
  vi.stubEnv("VERCEL_ENV", "");
  vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
  sessionStorage.clear();
  delete (window as DataLayerWindow).dataLayer;
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe("GoogleTagManager", () => {
  it("loads gtm.js late (lazyOnload) on a public page, with GTM's start marker", async () => {
    await renderAt("/events/neon-static", "?utm_source=google&near=Fitzroy");
    const tag = await screen.findByTestId("gtm");
    expect(tag).toHaveAttribute("data-src", "https://www.googletagmanager.com/gtm.js?id=GTM-TEST123");
    expect(tag).toHaveAttribute("data-strategy", "lazyOnload");
    const layer = (window as DataLayerWindow).dataLayer ?? [];
    expect(layer).toContainEqual(expect.objectContaining({ event: "gtm.js" }));
    expect(layer).toContainEqual({
      event: "sheltuh_page_view",
      page_location: "http://localhost:3000/events/neon-static?utm_source=google",
      page_path: "/events/neon-static",
    });
    expect(JSON.stringify(layer)).not.toContain("Fitzroy");
  });

  it.each(["/account", "/admin", "/dashboard", "/messages", "/tickets/received/abc", "/invite", "/auth/callback", "/checkout/pay"])(
    "loads nothing on %s",
    async (path) => {
      await renderAt(path, "?token=secret");
      expect(screen.queryByTestId("gtm")).toBeNull();
      expect((window as DataLayerWindow).dataLayer).toBeUndefined();
    },
  );

  it("loads early (afterInteractive) on the order page for the tab that paid", async () => {
    googleTagCheckoutStarted({ orderId: ORDER_ID }, { slug: "neon-static", title: "Neon Static" }, 1, false);
    await renderAt("/checkout/success", `?session_id=${ORDER_ID}`);
    expect(await screen.findByTestId("gtm")).toHaveAttribute("data-strategy", "afterInteractive");
    expect(JSON.stringify((window as DataLayerWindow).dataLayer)).not.toContain(ORDER_ID);
  });

  it("loads nothing on the order page opened any other way (the email's link, at the door)", async () => {
    await renderAt("/checkout/success", `?session_id=${ORDER_ID}`);
    expect(screen.queryByTestId("gtm")).toBeNull();
  });

  it("loads nothing for a browser that sends Do Not Track", async () => {
    vi.stubGlobal("navigator", { ...window.navigator, doNotTrack: "1" });
    await renderAt("/events");
    expect(screen.queryByTestId("gtm")).toBeNull();
    vi.unstubAllGlobals();
  });
});
