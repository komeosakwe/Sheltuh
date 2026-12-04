// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Nav from "@/components/Nav";
import { NavAccountProvider } from "@/components/nav/useNavAccount";
import type { ProfileRecord } from "@/lib/api/types";
import type { ProfileState } from "@/lib/auth/useProfile";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * The signed-in header's right side as Latte's 1201 ticket frames draw it (the "Header" instance 769:12481): the
 * avatar button is the member's photo in a 40px circle, loaded once the header row is on screen, without opening the
 * avatar menu, from the profile the page already loaded (no extra profile request); Messages is outlined.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/events",
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}));

let profileState: ProfileState = { status: "loading" };
vi.mock("@/lib/auth/useProfile", () => ({
  useProfile: () => ({ state: profileState, setProfile: vi.fn(), reload: vi.fn() }),
}));
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: false, organiser: null, error: null, refreshing: false, refetch: vi.fn(), authStatus: "signed-in" }),
}));
vi.mock("@/components/messages/UnreadProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/messages/UnreadProvider")>()),
  useUnread: () => ({ count: 3 }),
}));

const fetchAvatar = vi.fn();
vi.mock("@/lib/api/profiles", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/profiles")>()),
  fetchAvatar: (...args: unknown[]) => fetchAvatar(...args),
}));

/** A controllable IntersectionObserver: an element "comes into view" when the test says so. */
const observers: { callback: IntersectionObserverCallback; elements: Element[] }[] = [];
class FakeObserver {
  private entry: { callback: IntersectionObserverCallback; elements: Element[] };
  constructor(callback: IntersectionObserverCallback) {
    this.entry = { callback, elements: [] };
    observers.push(this.entry);
  }
  observe(element: Element) {
    this.entry.elements.push(element);
  }
  disconnect() {
    this.entry.elements = [];
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
}
function comeIntoView(element: Element) {
  for (const o of observers) {
    if (o.elements.includes(element)) {
      o.callback([{ isIntersecting: true, target: element } as IntersectionObserverEntry], {} as IntersectionObserver);
    }
  }
}

const THUMB = "/api/profiles/p-latte/avatar?size=thumb&v=2";
const LATTE: ProfileRecord = {
  displayName: "Latte",
  suspended: false,
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
  profileId: "p-latte",
  profileVisible: true,
  hasAvatar: true,
  avatarThumbUrl: THUMB,
};

beforeEach(() => {
  observers.length = 0;
  profileState = { status: "ready", profile: LATTE };
  fetchAvatar.mockReset();
  fetchAvatar.mockResolvedValue(new Blob(["x"], { type: "image/webp" }));
  vi.stubGlobal("IntersectionObserver", FakeObserver);
  Object.assign(URL, { createObjectURL: vi.fn(() => "blob:latte"), revokeObjectURL: vi.fn() });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderHeader() {
  const auth = fakeAuthValue({ email: "latte@example.com" });
  render(
    <FakeAuthProvider value={auth}>
      <NavAccountProvider>
        <Nav />
      </NavAccountProvider>
    </FakeAuthProvider>,
  );
  const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
  return { auth, avatar: within(desktopNav).getByRole("button", { name: "Account" }), desktopNav };
}

describe("signed-in header (Latte's 1201 frames)", () => {
  it("the avatar button shows the member's photo in the round 40px avatar once the header row is on screen, with the menu still closed", async () => {
    const { auth, avatar } = renderHeader();
    // The cream circle until the row is in view (on a phone the row is display:none, so it never fetches there).
    expect(avatar.querySelector("img")).toBeNull();
    expect(avatar.querySelector("[data-avatar-placeholder]")).toHaveClass("rounded-full", "bg-avatar-placeholder");
    expect(fetchAvatar).not.toHaveBeenCalled();
    const frame = avatar.querySelector(":scope > span[aria-hidden='true']");
    if (!frame) throw new Error("avatar frame not rendered");
    expect(frame).toHaveClass("size-10");
    expect(avatar).toHaveClass("nav-avatar", "rounded-full");
    act(() => comeIntoView(frame));
    await waitFor(() => expect(avatar.querySelector("img[data-member-photo]")).toHaveAttribute("src", "blob:latte"));
    const photo = avatar.querySelector("img[data-member-photo]");
    expect(photo).toHaveClass("size-full", "rounded-full", "object-cover");
    // Decorative: the button's name is what's read, unchanged.
    expect(photo).toHaveAttribute("alt", "");
    expect(avatar).toHaveAccessibleName("Account");
    // The profile's own thumbnail, with the bearer token: the existing photo request, nothing new.
    expect(fetchAvatar).toHaveBeenCalledTimes(1);
    expect(fetchAvatar).toHaveBeenCalledWith(THUMB, auth.getAccessToken, expect.any(AbortSignal));
    // Without opening the menu: still a closed disclosure, and the menu's own avatar hasn't fetched.
    expect(avatar).toHaveAttribute("aria-expanded", "false");
    expect(avatar).toHaveAttribute("popovertarget", "account-menu");
    expect(document.querySelector("#account-menu img[data-member-photo]")).toBeNull();
    // No initial, no caret.
    expect(avatar).toHaveTextContent(/^$/);
    expect(avatar.querySelector("svg")).toBeNull();
  });

  it("keeps the cream circle when the photo can't be loaded", async () => {
    fetchAvatar.mockRejectedValue(new Error("404"));
    const { avatar } = renderHeader();
    const frame = avatar.querySelector(":scope > span[aria-hidden='true']");
    if (!frame) throw new Error("avatar frame not rendered");
    act(() => comeIntoView(frame));
    await waitFor(() => expect(fetchAvatar).toHaveBeenCalledTimes(1));
    expect(avatar.querySelector("img")).toBeNull();
    expect(avatar.querySelector("[data-avatar-placeholder]")).toHaveClass("rounded-full", "bg-avatar-placeholder");
    expect(avatar).toHaveTextContent(/^$/);
  });

  it("Messages is the outlined button (no fill), its count the orange pill, its name with the count", () => {
    const { desktopNav } = renderHeader();
    const messages = within(desktopNav).getByRole("link", { name: "Messages, 3 unread" });
    expect(messages).toHaveClass("umlaut", "nav-outline");
    expect(messages).not.toHaveClass("nav-chip", "nav-button", "bg-foreground");
    expect(messages.className).not.toMatch(/(?:^|\s)bg-/);
    expect(messages.querySelector("[data-unread-badge]")).toHaveClass("bg-signal", "text-signal-foreground", "text-xs", "h-4", "px-2");
  });
});
