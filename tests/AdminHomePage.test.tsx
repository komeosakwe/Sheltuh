// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminSummaryContextValue } from "@/components/admin/AdminSummaryProvider";
import AdminLayout from "@/app/admin/layout";
import AdminHomePage from "@/app/admin/page";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { adminSummary, FakeAdminSummaryProvider } from "./test-utils/fakeAdminSummary";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

const { adminListEvents, adminListOrganisers } = vi.hoisted(() => ({
  adminListEvents: vi.fn(),
  adminListOrganisers: vi.fn(),
}));
vi.mock("@/lib/api/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/admin")>()),
  adminListEvents,
  adminListOrganisers,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

afterEach(cleanup);

function renderHub(auth: AuthContextValue, summary: Partial<AdminSummaryContextValue> = {}) {
  return render(
    <FakeAuthProvider value={auth}>
      <FakeAdminSummaryProvider value={summary}>
        <AdminLayout params={Promise.resolve({})}>
          <AdminHomePage />
        </AdminLayout>
      </FakeAdminSummaryProvider>
    </FakeAuthProvider>,
  );
}

const section = (name: string) => screen.getByRole("region", { name });

describe("Admin hub", () => {
  it("is in three sections, each a heading: Needs you, Manage, Done outside Sheltüh admin", () => {
    renderHub(fakeAuthValue({ isAdmin: true }), { summary: adminSummary() });
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Needs you",
      "Manage",
      "Done outside Sheltüh admin",
    ]);
    // The Needs you tiles, in a fixed order, each named by its queue and count.
    expect(within(section("Needs you")).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual([
      "/admin/reports",
      "/admin/events",
      "/admin/organisers",
      "/admin/emails",
    ]);
    expect(within(section("Done outside Sheltüh admin")).getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Refunds and disputes",
      "Who’s Going suspensions and switches",
      "Making someone an admin",
      "Moving a seat, or removing personal details from logs",
    ]);
  });

  it("each Needs you tile links to its queue, names its count and says what's waiting", async () => {
    adminListEvents.mockResolvedValue({
      items: [
        {
          eventId: "e1",
          moderationLog: [{ action: "submitted", at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString() }],
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    adminListOrganisers.mockResolvedValue({
      items: [{ organiserId: "o1", displayName: "Print Club", updatedAt: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString() }],
    });
    renderHub(fakeAuthValue({ isAdmin: true }), {
      summary: adminSummary({
        reportsOpen: { count: 3, oldestAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() },
        eventsPending: { count: 1, soonestStartsAt: null, startingSoon: 0, startingSoonHours: 72 },
        organisersPending: { count: 1, oldestAt: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString() },
        emailsFailed: { count: 2 },
      }),
    });
    const needs = section("Needs you");
    const reports = within(needs).getByRole("link", { name: "Member reports: 3" });
    expect(reports).toHaveAttribute("href", "/admin/reports");
    expect(reports).toHaveAccessibleDescription("Oldest waiting 2 h · Review →");
    // The oldest submission and application come from their queues once loaded.
    expect(await within(needs).findByText("Oldest waiting 3 h · Review →")).toBeInTheDocument();
    expect(await within(needs).findByText("Print Club · 4 h ago · Review →")).toBeInTheDocument();
    expect(within(needs).getByRole("link", { name: "Failed ticket emails: 2" })).toHaveAccessibleDescription(
      "Waiting for a resend · Review →",
    );
    // The count is orange when something's waiting, text/disabled at 0.
    expect(reports.querySelector("[data-needs-count]")).toHaveClass("text-signal");
  });

  it("a tile with nothing waiting stays a link, says All clear, and its 0 is greyed", () => {
    renderHub(fakeAuthValue({ isAdmin: true }), { summary: adminSummary() });
    const reports = within(section("Needs you")).getByRole("link", { name: "Member reports: 0" });
    expect(reports).toHaveAccessibleDescription("All clear");
    expect(reports.querySelector("[data-needs-count]")).toHaveClass("text-disabled");
    expect(screen.getByText(/· Nothing needs you$/)).toBeInTheDocument();
  });

  it("Manage links to the tools in the frame's order, each described by what it's for, with the door count", () => {
    renderHub(fakeAuthValue({ isAdmin: true }), {
      summary: adminSummary({ doorEvents: { count: 2, windowHours: 24 } }),
    });
    const manage = section("Manage");
    expect(within(manage).getAllByRole("link").map((l) => l.getAttribute("href"))).toEqual([
      "/admin/events?status=published",
      "/admin/events?status=published&view=recent",
      "/admin/organisers?status=approved",
      "/admin/events/new",
      "/admin/invites",
      "/admin/payouts",
      "/admin/trending",
      "/admin/campaign-links",
      "/admin/sales",
      "/admin/events?status=published&view=door",
      "/admin/two-step",
    ]);
    expect(within(manage).getByRole("link", { name: "Two-step sign-in" })).toHaveAccessibleDescription(
      "A code from your phone when you sign in to admin.",
    );
    expect(within(manage).getByRole("link", { name: "Door check-in 2 events in the next 24 hours" })).toHaveAccessibleDescription(
      "Sheltüh-run events only. Organisers run their own doors.",
    );
    expect(within(manage).getByRole("link", { name: "Invite someone" })).toHaveAccessibleDescription("As an organiser or a member.");
    expect(within(section("Done outside Sheltüh admin")).getByText(/Handled in Stripe/)).toBeInTheDocument();
  });

  it("Payouts: how many transfers are failed or held, as in the nav; All clear when none; no line from an older server", () => {
    const { unmount } = renderHub(fakeAuthValue({ isAdmin: true }), { summary: adminSummary({ transfersOpen: { count: 3 } }) });
    const card = within(section("Manage")).getByRole("link", { name: "Payouts 3 to check" });
    expect(card).toHaveAttribute("href", "/admin/payouts");
    expect(card).toHaveAccessibleDescription("Retry, release or cancel organiser transfers.");
    unmount();
    const one = renderHub(fakeAuthValue({ isAdmin: true }), { summary: adminSummary({ transfersOpen: { count: 0 } }) });
    expect(within(section("Manage")).getByRole("link", { name: "Payouts All clear" })).toBeInTheDocument();
    one.unmount();
    renderHub(fakeAuthValue({ isAdmin: true }), { summary: adminSummary({ transfersOpen: undefined }) });
    expect(within(section("Manage")).getByRole("link", { name: "Payouts" })).toBeInTheDocument();
  });

  it("Recently published: how many were published lately, linking to the recent view; None when none; nothing from an older server", () => {
    const { unmount } = renderHub(fakeAuthValue({ isAdmin: true }), {
      summary: adminSummary({ eventsPublishedByOrganisers: { count: 3, windowHours: 72 } }),
    });
    const card = within(section("Manage")).getByRole("link", { name: "Recently published 3 in the last 3 days" });
    expect(card).toHaveAttribute("href", "/admin/events?status=published&view=recent");
    expect(card).toHaveAccessibleDescription("Unpublish anything that shouldn’t be live.");
    unmount();
    const none = renderHub(fakeAuthValue({ isAdmin: true }), {
      summary: adminSummary({ eventsPublishedByOrganisers: { count: 0, windowHours: 72 } }),
    });
    expect(within(section("Manage")).getByRole("link", { name: "Recently published None in the last 3 days" })).toBeInTheDocument();
    none.unmount();
    renderHub(fakeAuthValue({ isAdmin: true }), { summary: adminSummary() });
    expect(within(section("Manage")).getByRole("link", { name: "Recently published" })).toBeInTheDocument();
  });

  it("while the counts load the cards say so; if they fail, an alert offers to check again and the links still work", () => {
    const { unmount } = renderHub(fakeAuthValue({ isAdmin: true }));
    expect(within(section("Needs you")).getAllByText("Checking…")).toHaveLength(4);
    unmount();
    const refresh = vi.fn();
    renderHub(fakeAuthValue({ isAdmin: true }), { summary: null, failed: true, refresh });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t check what’s waiting. The links still work.");
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    expect(refresh).toHaveBeenCalled();
    expect(within(section("Needs you")).getByRole("link", { name: /^Member reports/ })).toHaveAttribute("href", "/admin/reports");
  });

  it("if the API says the account isn't an admin any more, says so instead of checking forever", () => {
    renderHub(fakeAuthValue({ isAdmin: true }), { summary: null, denied: true });
    expect(screen.getByRole("alert")).toHaveTextContent("this account no longer has admin access");
    expect(screen.queryByText("Checking…")).toBeNull();
    expect(within(section("Needs you")).getAllByText("Couldn’t check")).toHaveLength(4);
    expect(within(section("Needs you")).getByRole("link", { name: /^Member reports/ })).toHaveAttribute("href", "/admin/reports");
  });

  it("shows the admin sub-nav to an admin", () => {
    renderHub(fakeAuthValue({ isAdmin: true }), { summary: adminSummary() });
    // The phone's tab strip and the side panel's list (a browser shows one: below or from 768px; jsdom has no CSS).
    expect(screen.getAllByRole("navigation", { name: "Admin" }).map((nav) => nav.getAttribute("data-admin-nav"))).toEqual(["tabs", "sidebar"]);
  });

  it("shows no admin page or sub-nav to a member without admin access", () => {
    renderHub(fakeAuthValue({ isAdmin: false }));
    expect(screen.queryByRole("navigation", { name: "Admin" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Needs you" })).toBeNull();
    expect(screen.getByRole("heading", { level: 1, name: "Admin" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Your account doesn’t have admin access.");
  });

  it("in the demo (accounts not configured) says so, and shows nothing else", () => {
    renderHub(fakeAuthValue({ configured: false, status: "signed-out" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Accounts aren’t configured in this environment yet.");
    expect(screen.queryByRole("navigation", { name: "Admin" })).toBeNull();
  });

  it("asks a signed-out visitor to sign in", () => {
    renderHub(fakeAuthValue({ status: "signed-out" }));
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });
});
