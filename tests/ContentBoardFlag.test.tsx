// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminShell from "@/components/admin/AdminShell";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { adminSummary, FakeAdminSummaryProvider } from "./test-utils/fakeAdminSummary";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * The content board's flag, NEXT_PUBLIC_CONTENT_BOARD (docs/architecture-content-board.md): on, admins and the
 * sales role get "Content" in the admin menu and the page; off, the link is hidden and the page is a 404. The
 * API's side is in tests/server/content-board.test.ts.
 */

let pathname = "/admin/content";
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const SALES = fakeAuthValue({ userId: "sales-1", email: "dhruv@sheltuh.example", isSales: true });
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

const places = () => screen.getAllByRole("navigation", { name: "Admin" }).map((nav) => within(nav).getAllByRole("link").map((link) => link.getAttribute("href")));

describe("with the flag on", () => {
  it("gives the sales role the content board beside the sales tracker, Content marked current", () => {
    vi.stubEnv("NEXT_PUBLIC_CONTENT_BOARD", "1");
    showShell(SALES, "/admin/content");
    expect(screen.getByText("The page")).toBeInTheDocument();
    expect(places()).toEqual([
      ["/admin/sales", "/admin/content"],
      ["/admin/sales", "/admin/content"],
    ]);
    expect(within(screen.getAllByRole("navigation", { name: "Admin" })[0]).getByRole("link", { name: "Content" })).toHaveAttribute("aria-current", "page");
  });

  it("adds Content to an admin's places, after Sales", () => {
    vi.stubEnv("NEXT_PUBLIC_CONTENT_BOARD", "1");
    showShell(ADMIN, "/admin/content");
    expect(places()[0].slice(-2)).toEqual(["/admin/sales", "/admin/content"]);
    expect(places()[0]).toHaveLength(11);
  });

  it("still refuses a member", () => {
    vi.stubEnv("NEXT_PUBLIC_CONTENT_BOARD", "1");
    showShell(MEMBER, "/admin/content");
    expect(screen.queryByText("The page")).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Your account doesn’t have admin access.");
  });
});

describe("with the flag off (the default)", () => {
  it("hides Content from an admin's places", () => {
    showShell(ADMIN, "/admin/sales");
    expect(places()[0]).not.toContain("/admin/content");
    expect(places()[0]).toHaveLength(10);
  });

  it("refuses the page to the sales role, as any other admin page", () => {
    showShell(SALES, "/admin/content");
    expect(screen.queryByText("The page")).toBeNull();
    expect(screen.getByRole("link", { name: "Open the sales tracker" })).toHaveAttribute("href", "/admin/sales");
  });

  it("makes the page a 404", async () => {
    const { default: Page } = await import("@/app/admin/content/page");
    expect(() => Page()).toThrow(/NEXT_HTTP_ERROR_FALLBACK;404/);
    vi.stubEnv("NEXT_PUBLIC_CONTENT_BOARD", "1");
    expect(() => Page()).not.toThrow();
  });
});
