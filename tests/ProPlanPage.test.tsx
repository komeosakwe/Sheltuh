// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ProPlanPage from "@/components/pro/ProPlanPage";
import { ApiError } from "@/lib/api/client";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { PLANS } from "../e2e/pro-mocks";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

let search = "";
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/pro",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));
let status = "approved";
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: { organiserId: "org-1", status }, error: null, refetch: vi.fn() }),
}));
vi.mock("@/lib/api/client", async (original) => ({ ...(await original<typeof import("@/lib/api/client")>()), isApiConfigured: true }));
const api = { getMyPlan: vi.fn(), startProCheckout: vi.fn(), openBillingPortal: vi.fn() };
vi.mock("@/lib/api/pro", () => ({
  getMyPlan: (...a: unknown[]) => api.getMyPlan(...a),
  startProCheckout: (...a: unknown[]) => api.startProCheckout(...a),
  openBillingPortal: (...a: unknown[]) => api.openBillingPortal(...a),
}));

/** Only 1 March 2027 and later are ahead: the plans' dates (e2e/pro-mocks.ts) are read against this. */
const NOW = Date.parse("2027-02-08T02:00:00.000Z");

beforeEach(() => {
  search = "";
  status = "approved";
  for (const fn of Object.values(api)) fn.mockReset();
  vi.spyOn(Date, "now").mockReturnValue(NOW);
  window.history.replaceState(null, "", "/dashboard/pro");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function show(auth: AuthContextValue = fakeAuthValue()) {
  return render(
    <FakeAuthProvider value={auth}>
      <ProPlanPage />
    </FakeAuthProvider>,
  );
}
const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);

describe("/dashboard/pro — with nothing to show", () => {
  it.each([
    ["Free with nothing on offer", () => api.getMyPlan.mockResolvedValue(PLANS.free)],
    ["no plans in the API (404)", () => api.getMyPlan.mockRejectedValue(new ApiError(404, "Not found"))],
  ])("%s: the page isn't here, and Pro isn't mentioned", async (_, answer) => {
    answer();
    const { container } = show();
    expect(await screen.findByText("That page isn’t here.")).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/\bPro\b|A\$/);
  });

  it("signed out: sign in, back to this page", () => {
    show(fakeAuthValue({ status: "signed-out", email: undefined }));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login?next=%2Fdashboard%2Fpro");
    expect(api.getMyPlan).not.toHaveBeenCalled();
  });

  it("couldn't load: says so, and Try again asks again", async () => {
    api.getMyPlan.mockRejectedValueOnce(new ApiError(400, "Oops")).mockResolvedValue(PLANS.trial);
    show();
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load your plan.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("You have Pro free until 31 March 2027")).toBeInTheDocument();
  });
});

describe("/dashboard/pro — what the host has", () => {
  it.each([
    ["offered", PLANS.offered, "You’re on Free", ["Get Pro"]],
    ["free access", PLANS.trial, "You have Pro free until 31 March 2027", []],
    ["paying", PLANS.active, "You have Pro", ["Manage billing"]],
    ["cancelled, still running", PLANS.cancelling, "You have Pro until 1 March 2027", ["Manage billing"]],
    ["payment failed, still running", PLANS.failed, "You have Pro until 15 February 2027", ["Manage billing"]],
    ["payment failed for good", PLANS.stopped, "Pro is off", ["Manage billing"]],
    ["first payment unfinished", PLANS.incomplete, "Your first payment wasn’t finished", ["Manage billing", "Get Pro"]],
    ["ended", PLANS.ended, "Your Pro ended on 1 February 2027", ["Get Pro", "Manage billing"]],
  ])("%s", async (_, plan, headline, actions) => {
    api.getMyPlan.mockResolvedValue(plan);
    show();
    expect(await screen.findByText(headline)).toBeInTheDocument();
    expect(buttons()).toEqual(actions);
  });

  it("the price is the shared one, a month", async () => {
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    show();
    expect(await screen.findByText("Pro is A$19 a month.")).toBeInTheDocument();
    expect(screen.getByText(/If you cancel, you keep Pro until the end of the month you’ve paid for\./)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Terms of Use" })).toHaveAttribute("href", "/terms");
  });

  it("the price is the API's", async () => {
    api.getMyPlan.mockResolvedValue({ ...PLANS.offered, billing: { ...PLANS.offered.billing, priceCents: 2500 } });
    show();
    expect(await screen.findByText("Pro is A$25 a month.")).toBeInTheDocument();
  });

  it("a payment that failed for good: neither Get Pro nor its price, the billing page only", async () => {
    api.getMyPlan.mockResolvedValue(PLANS.stopped);
    const { container } = show();
    await screen.findByText("Pro is off");
    expect(container).not.toHaveTextContent("A$19");
  });

  it.each([
    ["payment failed", { ...PLANS.failed, plan: "free", access: null }, "Payment failed", "Your Pro payment failed", "Stripe may try your card again unless you cancel."],
    ["cancelled", PLANS.cancelling, "Cancelled", "Your Pro is cancelled", "so the reports are off."],
    ["free access", PLANS.trial, "Reports off", "You have Pro free until 31 March 2027", "so the reports are off."],
  ])("suspended, %s", async (_, plan, pill, headline, line) => {
    status = "rejected";
    api.getMyPlan.mockResolvedValue(plan);
    show();
    expect(await screen.findByText(headline)).toBeInTheDocument();
    expect(screen.getByText(pill)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(line.replace(/\./g, "\\.")))).toBeInTheDocument();
  });

  it("suspended with a subscription: told it keeps going, and can manage it", async () => {
    status = "rejected";
    api.getMyPlan.mockResolvedValue({ ...PLANS.active, plan: "free", access: null });
    show();
    expect(await screen.findByText(/Your subscription keeps going until you cancel it\./)).toBeInTheDocument();
    expect(buttons()).toEqual(["Manage billing"]);
    expect(screen.queryByRole("link", { name: "Compare events" })).not.toBeInTheDocument();
  });
});

describe("/dashboard/pro — going to Stripe", () => {
  it("Get Pro asks for a checkout page, once however often it's pressed", async () => {
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    api.startProCheckout.mockImplementation(() => new Promise(() => {}));
    show();
    const get = await screen.findByRole("button", { name: "Get Pro" });
    fireEvent.click(get);
    fireEvent.click(get);
    expect(await screen.findByRole("button", { name: "Opening Stripe…" })).toBeInTheDocument();
    expect(api.startProCheckout).toHaveBeenCalledTimes(1);
  });

  it("already subscribed (409): the API's message, and the plan is read again", async () => {
    api.getMyPlan.mockResolvedValueOnce(PLANS.incomplete).mockResolvedValue(PLANS.failed);
    const message = "Your Pro subscription has a payment that didn't go through. Update your card on the billing page.";
    api.startProCheckout.mockRejectedValue(new ApiError(409, message, undefined, { code: "already_subscribed" }));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Get Pro" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await waitFor(() => expect(buttons()).toEqual(["Manage billing"]));
    expect(screen.getByRole("alert")).toHaveTextContent(message);
  });

  it.each([
    [404, "billing_off", "Pro isn’t on sale right now."],
    [409, "has_free_access", "You have Pro free right now, so there’s nothing to pay."],
    [502, "billing_unavailable", "We couldn’t reach Stripe. Nothing was charged. Try again in a few minutes."],
    [500, undefined, "That didn’t work, and nothing was charged. Try again."],
  ])("checkout refused (%i %s)", async (code, name, text) => {
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    api.startProCheckout.mockRejectedValue(new ApiError(code, "Refused", undefined, name ? { code: name } : undefined));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Get Pro" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("button", { name: "Get Pro" })).toBeEnabled();
  });

  it("refused because Pro went off sale: the reason stays, though there's no plan left to show", async () => {
    api.getMyPlan.mockResolvedValueOnce(PLANS.offered).mockResolvedValue(PLANS.free);
    api.startProCheckout.mockRejectedValue(new ApiError(404, "Off", undefined, { code: "billing_off" }));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Get Pro" }));
    await waitFor(() => expect(buttons()).toEqual([]));
    expect(screen.getByRole("alert")).toHaveTextContent("Pro isn’t on sale right now.");
    expect(screen.queryByText("That page isn’t here.")).not.toBeInTheDocument();
  });

  it.each([
    ["Stripe can't be reached (502)", new ApiError(502, "Bad", undefined, { code: "billing_unavailable" })],
    ["anything else (500)", new ApiError(500, "Oops")],
  ])("the billing page won't open, %s: another way to cancel, and nothing about charges", async (_, err) => {
    api.getMyPlan.mockResolvedValue(PLANS.active);
    api.openBillingPortal.mockRejectedValue(err);
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Manage billing" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      `We couldn’t open Stripe’s billing page. Try again in a few minutes. To cancel now, email ${SUPPORT_EMAIL}.`,
    );
    expect(within(alert).getByRole("link")).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`);
    expect(alert).not.toHaveTextContent(/charged/);
  });

  it("Stripe's page never comes: after a while the button can be pressed again", async () => {
    vi.useFakeTimers({ now: NOW });
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    // A fragment: jsdom can go there, and this page stays, as it does while a slow one loads.
    api.startProCheckout.mockResolvedValue({ url: "#stripe" });
    show();
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(screen.getByRole("button", { name: "Get Pro" }));
    await act(() => vi.advanceTimersByTimeAsync(9_000));
    expect(buttons()).toEqual(["Opening Stripe…"]);
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(buttons()).toEqual(["Get Pro"]);
  });

  it("Manage billing asks for the billing page, for a suspended host too", async () => {
    status = "rejected";
    api.getMyPlan.mockResolvedValue({ ...PLANS.active, plan: "free", access: null });
    api.openBillingPortal.mockImplementation(() => new Promise(() => {}));
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Manage billing" }));
    expect(api.openBillingPortal).toHaveBeenCalledTimes(1);
    expect(api.startProCheckout).not.toHaveBeenCalled();
  });
});

describe("/dashboard/pro — back from Stripe", () => {
  async function pass(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  it("done, but Stripe hasn't told us: waits, never offers Pro again, then says it's on", async () => {
    vi.useFakeTimers({ now: NOW });
    search = "checkout=done";
    api.getMyPlan.mockResolvedValueOnce(PLANS.offered).mockResolvedValueOnce(PLANS.offered).mockResolvedValue(PLANS.active);
    show();
    await pass(0);
    expect(screen.getByRole("status")).toHaveTextContent("We’re waiting for Stripe to confirm your payment.");
    expect(buttons()).toEqual([]);
    await pass(2100);
    expect(buttons()).toEqual([]);
    await pass(2100);
    expect(screen.getByRole("status")).toHaveTextContent("Thanks. Pro is on.");
    expect(screen.getByText("You have Pro")).toBeInTheDocument();
    const asked = api.getMyPlan.mock.calls.length;
    await pass(60_000);
    expect(api.getMyPlan).toHaveBeenCalledTimes(asked);
  });

  it("one check failing (503) while waiting changes nothing, and the next one lands", async () => {
    vi.useFakeTimers({ now: NOW });
    search = "checkout=done";
    api.getMyPlan
      .mockResolvedValueOnce(PLANS.offered)
      .mockRejectedValueOnce(new ApiError(503, "Unavailable"))
      .mockResolvedValue(PLANS.active);
    show();
    await pass(0);
    await pass(2100);
    expect(api.getMyPlan).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("status")).toHaveTextContent("We’re waiting for Stripe");
    expect(screen.queryByText(/Couldn’t load your plan/)).not.toBeInTheDocument();
    await pass(2100);
    expect(screen.getByRole("status")).toHaveTextContent("Thanks. Pro is on.");
  });

  it("back in this tab: asked again, and a failure (503) leaves the plan where it was", async () => {
    api.getMyPlan.mockResolvedValueOnce(PLANS.active).mockRejectedValueOnce(new ApiError(503, "Unavailable")).mockResolvedValue(PLANS.cancelling);
    show();
    await screen.findByText("You have Pro");
    const comeBack = () => act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await comeBack();
    await waitFor(() => expect(api.getMyPlan).toHaveBeenCalledTimes(2));
    expect(screen.getByText("You have Pro")).toBeInTheDocument();
    expect(buttons()).toEqual(["Manage billing"]);
    await comeBack();
    expect(await screen.findByText("You have Pro until 1 March 2027")).toBeInTheDocument();
  });

  it("still nothing after half a minute: don't pay again, and stops asking", async () => {
    vi.useFakeTimers({ now: NOW });
    search = "checkout=done";
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    show();
    await pass(0);
    for (let i = 0; i < 16; i++) await pass(2100);
    expect(screen.getByRole("status")).toHaveTextContent("You don’t need to pay again.");
    expect(buttons()).toEqual(["Check again"]);
    const asked = api.getMyPlan.mock.calls.length;
    expect(asked).toBeLessThanOrEqual(17);
    await pass(60_000);
    expect(api.getMyPlan).toHaveBeenCalledTimes(asked);
  });

  it("an old subscription that ended isn't taken for the new one", async () => {
    vi.useFakeTimers({ now: NOW });
    search = "checkout=done";
    api.getMyPlan.mockResolvedValue(PLANS.ended);
    show();
    await pass(0);
    expect(screen.getByRole("status")).toHaveTextContent("We’re waiting for Stripe");
  });

  it("paid, then suspended before coming back: Stripe has told us, so it isn't waiting", async () => {
    search = "checkout=done";
    status = "rejected";
    api.getMyPlan.mockResolvedValue({ ...PLANS.active, plan: "free", access: null });
    show();
    expect(await screen.findByRole("button", { name: "Manage billing" })).toBeInTheDocument();
    expect(screen.queryByText(/waiting for Stripe/)).not.toBeInTheDocument();
  });

  it("cancelled: nothing was charged, Get Pro is still there, and the address is tidied", async () => {
    search = "checkout=cancelled";
    window.history.replaceState(null, "", "/dashboard/pro?checkout=cancelled");
    api.getMyPlan.mockResolvedValue(PLANS.offered);
    show();
    expect(await screen.findByText("You left before paying, so nothing was charged.")).toBeInTheDocument();
    expect(buttons()).toEqual(["Get Pro"]);
    expect(window.location.search).toBe("");
  });
});
