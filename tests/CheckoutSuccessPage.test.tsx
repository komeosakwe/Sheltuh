// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CheckoutSuccessPage from "@/app/checkout/success/page";
import { NavAccountProvider } from "@/components/nav/useNavAccount";
import { sampleTicketOrder } from "@/lib/sample-order";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

// The demo: no API (whatever this machine's env says). The live page's own behaviour: tests/CheckoutConfirmation.test.tsx.
vi.mock("@/lib/api/client", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/api/client")>()), isApiConfigured: false }));
vi.mock("next/navigation", () => ({ usePathname: () => "/checkout/success", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }) }));
// The live page, which the demo must never render (it would look the order up).
vi.mock("@/components/CheckoutConfirmation", () => ({ default: () => <p>live order lookup</p> }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("/checkout/success in the demo (no API)", () => {
  it("shows the sample ticket (DemoTicket), not the live order lookup, and asks the network for nothing", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const sample = sampleTicketOrder();
    if (!sample) throw new Error("the samples have no ticketed event");
    // The demo has no accounts (the root layout's providers, as the demo has them): the page's own panel, no sidebar.
    const { container } = render(
      <FakeAuthProvider value={fakeAuthValue({ configured: false, status: "signed-out", email: undefined })}>
        <NavAccountProvider>
          <CheckoutSuccessPage />
        </NavAccountProvider>
      </FakeAuthProvider>,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName(`Hi, you’re in. Here’s your ticket to ${sample.event.title}.`);
    expect(screen.getByRole("region", { name: "Your tickets" })).toHaveTextContent(sample.event.title);
    expect(screen.getByText("Order #DEMO0001 · Confirmed")).toBeInTheDocument();
    expect(container.querySelector("[data-account-sidebar]")).toBeNull();
    expect(screen.queryByText("live order lookup")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});
