// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { Suspense, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AnalyticsOverview from "@/components/analytics/AnalyticsOverview";
import EventAnalytics from "@/components/analytics/EventAnalytics";
import OrganiserGate from "@/components/dashboard/OrganiserGate";
import PlanSettingsCard from "@/components/pro/PlanSettingsCard";
import { ApiError } from "@/lib/api/client";
import { resetAccountStores } from "@/lib/auth/account-store";
import { insights, PLANS } from "../e2e/pro-mocks";
import { eventReport, overview, stubMatchMedia } from "./test-utils/analyticsFixtures";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * Pro's golden rule: until something is switched on for a host, their pages
 * are exactly as they were. Each page is compared with itself where the plan
 * can't even be asked for (`configured` false, as in demo mode).
 */
let status = "approved";
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/analytics",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: { organiserId: "org-1", status }, error: null, refetch: vi.fn() }),
}));
let configured = true;
let failReport = false;
let search = "";
vi.mock("@/lib/api/client", async (original) => ({
  ...(await original<typeof import("@/lib/api/client")>()),
  get isApiConfigured() {
    return configured;
  },
}));
const pro = { getMyPlan: vi.fn(), getEventInsights: vi.fn(), compareEvents: vi.fn() };
vi.mock("@/lib/api/pro", () => ({
  getMyPlan: (...a: unknown[]) => pro.getMyPlan(...a),
  getEventInsights: (...a: unknown[]) => pro.getEventInsights(...a),
  compareEvents: (...a: unknown[]) => pro.compareEvents(...a),
}));
vi.mock("@/lib/api/analytics", () => ({
  getAnalyticsOverview: async () => overview({ events: [1, 2, 3].map((n) => ({ ...overview().events[0], eventId: `evt-${n}` })) }),
  getEventAnalytics: async () => {
    if (failReport) throw new ApiError(500, "Oops");
    return eventReport();
  },
  listTrackingLinks: async () => ({ items: [] }),
}));

const PAGES: [name: string, status: string, page: ReactNode, ready: () => Promise<unknown>][] = [
  ["the event report", "approved", <EventAnalytics key="p" eventId="evt-1" />, () => screen.findByRole("heading", { name: "How we count" })],
  ["the overview", "approved", <AnalyticsOverview key="p" />, () => screen.findByRole("heading", { name: "By event" })],
  ["a suspended host's dashboard", "rejected", <OrganiserGate key="p" title="Overview" signInText="Sign in to see your dashboard.">{() => null}</OrganiserGate>, () => screen.findByRole("link", { name: "View application" })],
];

beforeEach(() => {
  stubMatchMedia();
  configured = true;
  failReport = false;
  search = "";
  for (const fn of Object.values(pro)) fn.mockReset();
  pro.getEventInsights.mockResolvedValue(insights());
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "matchMedia");
});

async function html(page: ReactNode, ready: () => Promise<unknown>) {
  const { container } = render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <Suspense fallback={null}>{page}</Suspense>
    </FakeAuthProvider>,
  );
  await ready();
  if (configured) await waitFor(() => expect(pro.getMyPlan).toHaveBeenCalled());
  // The plan's answer, and anything it would have led to.
  await new Promise((resolve) => setTimeout(resolve, 20));
  // React's generated ids count up across the file.
  const markup = container.innerHTML.replace(/_r_[0-9a-z]+_/g, "id");
  cleanup();
  resetAccountStores();
  return markup;
}

describe.each(PAGES)("%s", (_, hostStatus, page, ready) => {
  beforeEach(() => {
    status = hostStatus;
  });

  it.each([
    ["Free with nothing on offer", () => pro.getMyPlan.mockResolvedValue(PLANS.free)],
    ["no plans in the API (404)", () => pro.getMyPlan.mockRejectedValue(new ApiError(404, "Not found"))],
    ["the plan failing (500)", () => pro.getMyPlan.mockRejectedValue(new ApiError(500, "Oops"))],
    ["the plan still loading", () => pro.getMyPlan.mockImplementation(() => new Promise(() => {}))],
  ])("is exactly as before with %s, and asks for no Pro report", async (_name, answer) => {
    configured = false;
    const before = await html(page, ready);
    configured = true;
    answer();
    expect(await html(page, ready)).toBe(before);
    expect(pro.getMyPlan).toHaveBeenCalledTimes(1);
    expect(pro.getEventInsights).not.toHaveBeenCalled();
    expect(pro.compareEvents).not.toHaveBeenCalled();
  });

  it("does change once they have something (so the comparison above means something)", async () => {
    configured = false;
    const before = await html(page, ready);
    configured = true;
    pro.getMyPlan.mockResolvedValue(PLANS.active);
    expect(await html(page, ready)).not.toBe(before);
  });
});

describe("Settings' plan card", () => {
  it("nothing for a host on Free with nothing on offer", async () => {
    pro.getMyPlan.mockResolvedValue(PLANS.free);
    expect(await html(<PlanSettingsCard className="" />, async () => {})).toBe("");
  });

  it("their plan, for a host who has one", async () => {
    pro.getMyPlan.mockResolvedValue(PLANS.trial);
    render(
      <FakeAuthProvider value={fakeAuthValue()}>
        <PlanSettingsCard className="" />
      </FakeAuthProvider>,
    );
    expect(await screen.findByText("You have Pro free until 31 March 2027.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See your plan" })).toHaveAttribute("href", "/dashboard/pro");
  });
});

it("a suspended host who has paid gets the way to their plan", async () => {
  status = "rejected";
  pro.getMyPlan.mockResolvedValue({ ...PLANS.active, plan: "free", access: null });
  render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <OrganiserGate title="Overview" signInText="Sign in to see your dashboard.">
        {() => null}
      </OrganiserGate>
    </FakeAuthProvider>,
  );
  expect(await screen.findByRole("link", { name: "Your plan" })).toHaveAttribute("href", "/dashboard/pro");
  expect(screen.getByText(/You can still see and cancel your Pro subscription\./)).toBeInTheDocument();
});

it.each([
  ["cancelled", PLANS.cancelling],
  ["ended", PLANS.ended],
])("a suspended host whose subscription is %s isn't told there's something to cancel", async (_, plan) => {
  status = "rejected";
  pro.getMyPlan.mockResolvedValue(plan);
  render(
    <FakeAuthProvider value={fakeAuthValue()}>
      <OrganiserGate title="Overview" signInText="Sign in to see your dashboard.">
        {() => null}
      </OrganiserGate>
    </FakeAuthProvider>,
  );
  expect(await screen.findByText(/You can still see your Pro plan and invoices\./)).toBeInTheDocument();
});

it("the event's own report failing: no link down to reports that aren't there", async () => {
  status = "approved";
  pro.getMyPlan.mockResolvedValue(PLANS.trial);
  const page = () => (
    <FakeAuthProvider value={fakeAuthValue()}>
      <Suspense fallback={null}>
        <EventAnalytics eventId="evt-1" />
      </Suspense>
    </FakeAuthProvider>
  );
  const { rerender } = render(page());
  expect(await screen.findByRole("link", { name: "Pro insights" })).toBeInTheDocument();
  // Another range, and that one fails: the last one's numbers go.
  failReport = true;
  search = "range=7d";
  rerender(page());
  expect(await screen.findByText("Couldn’t load analytics.")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Pro insights" })).not.toBeInTheDocument();
});
