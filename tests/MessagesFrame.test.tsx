// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessagesFrame from "@/components/messages/MessagesFrame";

/**
 * /messages as Latte's split view (demo mode: the sample conversations, no API): the title, the
 * conversation list beside the open conversation (the page), the open one marked in the list, and
 * /messages/blocked left as a page of its own.
 */

let segment: string | null = null;
vi.mock("next/navigation", () => ({
  usePathname: () => (segment ? `/messages/${segment}` : "/messages"),
  useSelectedLayoutSegments: () => (segment ? segment.split("/") : []),
  useRouter: () => ({ push: vi.fn() }),
}));

beforeEach(() => {
  segment = null;
});
afterEach(cleanup);

function renderFrame() {
  return render(
    <MessagesFrame>
      <section aria-label="Open conversation">thread</section>
    </MessagesFrame>,
  );
}

describe("MessagesFrame", () => {
  it("on /messages: the title is the h1, the list sits beside the page, nothing is marked open", () => {
    renderFrame();
    expect(screen.getByRole("heading", { level: 1, name: "Messages" })).toBeInTheDocument();
    // Blocked members is in Settings → Privacy, as the frames have no link here.
    expect(screen.queryByRole("link", { name: "Blocked members" })).toBeNull();
    const list = screen.getByRole("list", { name: "Conversations" });
    const page = screen.getByRole("region", { name: "Open conversation" });
    // The list comes first (on its own on phones, on the left from 768px), in one row with the page.
    expect(list.compareDocumentPosition(page) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(list).getAllByRole("link").length).toBeGreaterThan(0);
    expect(list.querySelector('[aria-current="page"]')).toBeNull();
    // Nothing is hidden on a phone, and there's nowhere to go back to.
    expect(list.closest(".hidden")).toBeNull();
    expect(screen.queryByRole("link", { name: "All messages" })).toBeNull();
  });

  it("on a conversation: marks it in the list, and leaves the h1 to the thread", () => {
    segment = "priya-r";
    renderFrame();
    expect(screen.queryByRole("heading", { level: 1, name: "Messages" })).toBeNull();
    expect(screen.getByText("Messages", { selector: "p" })).toHaveClass("heading-page");
    const current = within(screen.getByRole("list", { name: "Conversations" })).getByRole("link", {
      current: "page",
    });
    expect(current).toHaveAttribute("href", "/messages/priya-r");
    expect(current).toHaveTextContent("Priya R.");
  });

  it("on a conversation, a phone gets it alone: the title and list are for 768px and up, All messages for below", () => {
    segment = "priya-r";
    renderFrame();
    expect(screen.getByText("Messages", { selector: "p" }).closest(".hidden")).toHaveClass("md:block");
    expect(screen.getByRole("list", { name: "Conversations" }).closest(".hidden")).toHaveClass("md:contents");
    expect(screen.getByRole("region", { name: "Open conversation" }).closest(".hidden")).toBeNull();
    const back = screen.getByRole("link", { name: "All messages" });
    expect(back).toHaveAttribute("href", "/messages");
    expect(back.closest("[data-back-to-messages]")).toHaveClass("md:hidden");
  });

  it("leaves /messages/blocked as a page of its own", () => {
    segment = "blocked";
    renderFrame();
    expect(screen.queryByRole("list", { name: "Conversations" })).toBeNull();
    expect(screen.queryByText("Messages")).toBeNull();
    expect(screen.getByRole("region", { name: "Open conversation" })).toBeInTheDocument();
  });
});
