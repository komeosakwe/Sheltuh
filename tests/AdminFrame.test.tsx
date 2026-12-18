// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import AdminFrame from "@/components/admin/AdminFrame";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";
import { adminSummary, FakeAdminSummaryProvider } from "./test-utils/fakeAdminSummary";

let pathname = "/admin";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

afterEach(() => {
  cleanup();
  pathname = "/admin";
});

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

  it.each(["/admin/events/new", "/admin/events/evt-1/edit"])(
    "the event editor (%s) opens with it collapsed and 24px in, for the form and preview",
    (path) => {
      pathname = path;
      renderFrame();
      expect(sidebar()).toHaveAttribute("data-collapsed");
      expect(panel()).toHaveClass("lg:p-6");
      expect(screen.getByRole("button", { name: "Open the admin menu" })).toHaveAttribute("aria-expanded", "false");
    },
  );
});
