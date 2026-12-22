// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Nav from "@/components/Nav";
import { NavAccountProvider } from "@/components/nav/useNavAccount";
import { UNREAD_POLL_MS, UnreadProvider } from "@/components/messages/UnreadProvider";
import { ApiError } from "@/lib/api/client";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/client")>()),
  isApiConfigured: true,
}));
const getUnreadCount = vi.fn();
vi.mock("@/lib/api/messages", () => ({
  getUnreadCount: (...args: unknown[]) => getUnreadCount(...args),
}));

let visibility: DocumentVisibilityState = "visible";
beforeEach(() => {
  vi.useFakeTimers();
  getUnreadCount.mockReset();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderNav(auth: AuthContextValue = fakeAuthValue()) {
  return render(
    <FakeAuthProvider value={auth}>
      <UnreadProvider>
        <NavAccountProvider>
          <Nav />
        </NavAccountProvider>
      </UnreadProvider>
    </FakeAuthProvider>,
  );
}

function messagesLinks() {
  return screen.getAllByRole("link", { name: /^Messages/, hidden: true });
}

describe("Unread badge", () => {
  it("shows the count on Messages in the desktop row and the avatar menu, in the link's name, not as a live region", async () => {
    getUnreadCount.mockResolvedValue({ count: 3 });
    const { container } = renderNav();
    await advance(0);
    const links = messagesLinks();
    // The desktop chip, the avatar menu's row and the phone drawer's row.
    expect(links).toHaveLength(3);
    const drawerRow = links.find((link) => link.closest("#site-menu"));
    const counted = links.filter((link) => link !== drawerRow);
    expect(counted).toHaveLength(2);
    for (const link of counted) {
      expect(link).toHaveAttribute("href", "/messages");
      expect(link).toHaveAccessibleName("Messages, 3 unread");
      expect(link.querySelector("[data-unread-badge]")).toHaveTextContent("3");
    }
    // The header's Messages chip and the avatar menu's row carry it as the board's orange 24 × 16 pill with a
    // black number (6.18:1).
    for (const link of counted) expect(link.querySelector("[data-unread-badge]")).toHaveClass("bg-signal", "text-signal-foreground", "h-4", "min-w-6", "rounded-full");
    // The phone drawer's row has none: the "Menu drawer / Mobile" board draws its rows without counts.
    expect(drawerRow).toHaveAccessibleName("Messages");
    expect(drawerRow?.querySelector("[data-unread-badge]")).toBeNull();
    // Background changes aren't announced.
    // (The header search's location panel has its own status lines, for its own results.)
    expect(
      Array.from(container.querySelectorAll("[aria-live], [role='status'], [role='alert']")).filter((el) => !el.closest("[role='search']")),
    ).toEqual([]);
    expect(getUnreadCount).toHaveBeenCalledTimes(1);
  });

  it("shows nothing when nothing is unread, and caps big numbers at 99+", async () => {
    getUnreadCount.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 120 });
    renderNav();
    await advance(0);
    expect(messagesLinks()[0]).toHaveAccessibleName("Messages");
    expect(document.querySelector("[data-unread-badge]")).toBeNull();
    await advance(UNREAD_POLL_MS);
    expect(messagesLinks()[0].querySelector("[data-unread-badge]")).toHaveTextContent("99+");
    expect(messagesLinks()[0]).toHaveAccessibleName("Messages, 120 unread");
  });

  it("checks every 60s while the page is visible, and pauses while it's hidden", async () => {
    getUnreadCount.mockResolvedValue({ count: 1 });
    renderNav();
    await advance(0);
    expect(getUnreadCount).toHaveBeenCalledTimes(1);
    await advance(UNREAD_POLL_MS);
    expect(getUnreadCount).toHaveBeenCalledTimes(2);

    visibility = "hidden";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(UNREAD_POLL_MS * 5);
    expect(getUnreadCount).toHaveBeenCalledTimes(2);

    visibility = "visible";
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await advance(0);
    expect(getUnreadCount).toHaveBeenCalledTimes(3);
  });

  it("a member who can't use messages yet (403, unverified) gets no badge, and it stops asking", async () => {
    getUnreadCount.mockRejectedValue(new ApiError(403, "Verify your email address first."));
    renderNav();
    await advance(0);
    expect(document.querySelector("[data-unread-badge]")).toBeNull();
    await advance(UNREAD_POLL_MS * 3);
    expect(getUnreadCount).toHaveBeenCalledTimes(1);
  });

  it("keeps the last count through a failed check and tries again next time", async () => {
    getUnreadCount
      .mockResolvedValueOnce({ count: 2 })
      .mockRejectedValueOnce(new ApiError(503, "Unavailable"))
      .mockResolvedValueOnce({ count: 4 });
    renderNav();
    await advance(0);
    await advance(UNREAD_POLL_MS);
    expect(messagesLinks()[0]).toHaveAccessibleName("Messages, 2 unread");
    await advance(UNREAD_POLL_MS);
    expect(messagesLinks()[0]).toHaveAccessibleName("Messages, 4 unread");
  });

  it("signed out or in demo mode: no Messages link and no requests", async () => {
    renderNav(fakeAuthValue({ status: "signed-out", email: undefined }));
    await advance(UNREAD_POLL_MS);
    expect(screen.queryAllByRole("link", { name: /^Messages/, hidden: true })).toHaveLength(0);
    cleanup();
    renderNav(fakeAuthValue({ configured: false, status: "signed-out", email: undefined }));
    await advance(UNREAD_POLL_MS);
    expect(screen.queryAllByRole("link", { name: /^Messages/, hidden: true })).toHaveLength(0);
    expect(getUnreadCount).not.toHaveBeenCalled();
  });

  it("puts no count on the phone Menu button, as the boards draw it", async () => {
    getUnreadCount.mockResolvedValue({ count: 3 });
    renderNav();
    await advance(0);
    expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();
    expect(document.querySelector("[data-menu-unread]")).toBeNull();
  });

  it("no count, no Menu badge", async () => {
    getUnreadCount.mockResolvedValue({ count: 0 });
    renderNav();
    await advance(0);
    expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();
    expect(document.querySelector("[data-menu-unread]")).toBeNull();
  });
});
