// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminShell from "@/components/admin/AdminShell";
import SalesAccount from "@/components/admin/sales/SalesAccount";
import SalesAdminPage from "@/components/admin/sales/SalesAdminPage";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import type { SalesCard } from "@/lib/sales";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { adminSummary, FakeAdminSummaryProvider } from "./test-utils/fakeAdminSummary";
import { salesCard } from "./test-utils/sales";

/**
 * The sales role in the admin pages (docs/architecture.md, "Sales tracker"): the sales tracker in the admin
 * frame with Sales its only place, and every other admin page refused. The API refuses it too
 * (tests/server/sales-role.test.ts); this is what the pages show.
 */

let pathname = "/admin/sales";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

afterEach(() => {
  cleanup();
  pathname = "/admin/sales";
});

const SALES = fakeAuthValue({ userId: "sales-1", email: "dana@sheltuh.example", isSales: true });
const ADMIN = fakeAuthValue({ userId: "admin-1", email: "alex@sheltuh.example", isAdmin: true });
const MEMBER = fakeAuthValue({ userId: "member-1", email: "member@example.com" });

function showShell(auth: AuthContextValue, at: string) {
  pathname = at;
  return render(
    <FakeAuthProvider value={auth}>
      <FakeAdminSummaryProvider value={{ summary: auth.isAdmin ? adminSummary({}) : null }}>
        <AdminShell>
          <p>The page</p>
        </AdminShell>
      </FakeAdminSummaryProvider>
    </FakeAuthProvider>,
  );
}

const places = () =>
  screen.getAllByRole("navigation", { name: "Admin" }).map((nav) => within(nav).getAllByRole("link").map((link) => link.getAttribute("href")));

describe("AdminShell and the sales role", () => {
  it.each(["/admin/sales", "/admin/sales/connected"])("opens %s in the admin frame, with Sales the only place", (at) => {
    showShell(SALES, at);
    expect(screen.getByText("The page")).toBeInTheDocument();
    // The tab strip and the sidebar: one place each.
    expect(places()).toEqual([["/admin/sales"], ["/admin/sales"]]);
    expect(screen.getAllByText("Sheltüh sales").length).toBeGreaterThan(0);
    expect(screen.queryByText("Sheltüh admin")).toBeNull();
    expect(screen.getAllByText("dana@sheltuh.example · Sales").length).toBeGreaterThan(0);
  });

  it.each(["/admin", "/admin/events", "/admin/events/e1/edit", "/admin/organisers", "/admin/reports", "/admin/payouts", "/admin/emails", "/admin/banners", "/admin/invites", "/admin/trending", "/admin/salesx"])(
    "refuses %s: no page, no admin places, and the way to the sales tracker",
    (at) => {
      showShell(SALES, at);
      expect(screen.queryByText("The page")).toBeNull();
      expect(screen.queryByRole("navigation", { name: "Admin" })).toBeNull();
      expect(screen.getByRole("alert")).toHaveTextContent("Your account has access to the sales tracker only.");
      expect(screen.getByRole("link", { name: "Open the sales tracker" })).toHaveAttribute("href", "/admin/sales");
    },
  );

  it("refuses a member on the sales tracker as on any admin page", () => {
    showShell(MEMBER, "/admin/sales");
    expect(screen.queryByText("The page")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Your account doesn’t have admin access.");
    expect(screen.queryByRole("link", { name: "Open the sales tracker" })).toBeNull();
  });

  it("is unchanged for an admin: every page, every place", () => {
    showShell(ADMIN, "/admin/events");
    expect(screen.getByText("The page")).toBeInTheDocument();
    expect(places()[0]).toHaveLength(10);
    expect(screen.getAllByText("Sheltüh admin").length).toBeGreaterThan(0);
    expect(screen.getAllByText("alex@sheltuh.example · Admin").length).toBeGreaterThan(0);
  });
});

describe("the sales tracker's pages for the sales role", () => {
  const crumbs = (auth: AuthContextValue, extra?: { href: string; label: string }[]) => {
    render(
      <FakeAuthProvider value={auth}>
        <SalesAdminPage crumbs={extra} title="Connect Gmail">
          <p>Body</p>
        </SalesAdminPage>
      </FakeAuthProvider>,
    );
    const trail = within(screen.getByRole("navigation", { name: "Breadcrumb" }));
    const shown = trail.getAllByRole("listitem").map((item) => [item.textContent?.replace("/", "").trim(), item.querySelector("a")?.getAttribute("href") ?? null]);
    cleanup();
    return shown;
  };

  it("starts the breadcrumbs at the sales tracker (it can't open the admin hub); an admin's start at Admin", () => {
    const sales = [{ href: "/admin/sales", label: "Sales" }];
    expect(crumbs(SALES, sales)).toEqual([
      ["Sales", "/admin/sales"],
      ["Connect Gmail", null],
    ]);
    expect(crumbs(ADMIN, sales)).toEqual([
      ["Admin", "/admin"],
      ["Sales", "/admin/sales"],
      ["Connect Gmail", null],
    ]);
  });

  it("offers no organiser search or organiser page: an admin links their account", () => {
    const onLink = vi.fn();
    const show = (auth: AuthContextValue, account: SalesCard["account"]) =>
      render(
        <FakeAuthProvider value={auth}>
          <SalesAccount person={salesCard({ id: "p1", account })} today="2027-01-20" onLink={onLink} />
        </FakeAuthProvider>,
      );
    show(SALES, null);
    expect(screen.queryByRole("button", { name: "Link their account" })).toBeNull();
    expect(screen.getByText("Not linked yet. An admin can link their account.")).toBeInTheDocument();
    cleanup();
    const linked = { name: "Art Club Events", approved: true, liveEvents: 2, ticketsSold: 64, nextEventOn: null, lastEventOn: null };
    show(SALES, linked);
    expect(screen.getByText("Art Club Events")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open organiser/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Unlink" })).toBeInTheDocument();
    cleanup();
    show(ADMIN, null);
    expect(screen.getByRole("button", { name: "Link their account" })).toBeInTheDocument();
    cleanup();
    show(ADMIN, linked);
    expect(screen.getByRole("link", { name: /Open organiser/ })).toBeInTheDocument();
  });
});
