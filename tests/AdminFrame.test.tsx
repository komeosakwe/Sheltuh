// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminFrame from "@/components/admin/AdminFrame";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { adminSummary, FakeAdminSummaryProvider } from "./test-utils/fakeAdminSummary";

let pathname = "/admin";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const realMatchMedia = window.matchMedia;

afterEach(() => {
  cleanup();
  pathname = "/admin";
  window.matchMedia = realMatchMedia;
});

/** Below 1024px (jsdom has no matchMedia, which the frame reads as wide). */
function narrow() {
  window.matchMedia = ((query: string) => ({
    media: query,
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
}

function renderFrame() {
  return render(
    <FakeAuthProvider value={fakeAuthValue({ email: "admin@sheltuh.example", isAdmin: true })}>
      <FakeAdminSummaryProvider value={{ summary: adminSummary({}) }}>
        <AdminFrame>
          <p>Page</p>
        </AdminFrame>
      </FakeAdminSummaryProvider>
    </FakeAuthProvider>,
  );
}

const sidebar = () => document.querySelector("[data-admin-sidebar]")!;
const panel = () => document.querySelector("[data-admin-main]")!;

describe("AdminFrame", () => {
  it("opens with the sidebar expanded, and it collapses to one button and opens again", () => {
    renderFrame();
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
    expect(panel()).toHaveClass("lg:p-12");
    fireEvent.click(screen.getByRole("button", { name: "Close the admin menu" }));
    expect(sidebar()).toHaveAttribute("data-collapsed");
    fireEvent.click(screen.getByRole("button", { name: "Open the admin menu" }));
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
  });

  it.each(["/admin/events/new", "/admin/events/evt-1/edit", "/admin/sales"])(
    "the event editor and sales (%s) open with it collapsed and 24px in, for their width",
    (path) => {
      pathname = path;
      renderFrame();
      expect(sidebar()).toHaveAttribute("data-collapsed");
      expect(panel()).toHaveClass("lg:p-6");
      expect(screen.getByRole("button", { name: "Open the admin menu" })).toHaveAttribute("aria-expanded", "false");
    },
  );

  it("below 768px the places are the tab strip; from 768px the side panel, the same at every width", () => {
    renderFrame();
    expect(document.querySelector('[data-admin-nav="tabs"]')).toHaveClass("md:hidden");
    expect(sidebar()).toHaveAttribute("data-dash-side", "beside");
    expect(sidebar()).toContainElement(document.querySelector('[data-admin-nav="sidebar"]') as HTMLElement);
  });

  it("below 1024px » opens the same sidebar as a drawer (places, Log out); « and choosing a place close it", () => {
    narrow();
    renderFrame();
    const open = screen.getByRole("button", { name: "Open the admin menu" });
    expect(open).toHaveAttribute("aria-haspopup", "dialog");
    expect(open).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(open);
    const drawer = screen.getByRole("dialog", { name: "Admin menu" });
    expect(open).toHaveAttribute("aria-expanded", "true");
    expect(within(drawer).getAllByRole("button")[0]).toHaveAccessibleName("Close the admin menu");
    expect(within(drawer).getByText("Sheltüh admin")).toBeInTheDocument();
    expect(within(drawer).getByRole("button", { name: "Log out" })).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole("link", { name: "Invites" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(open);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Close the admin menu" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // The desktop's choice is untouched.
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
  });
});
