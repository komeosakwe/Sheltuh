// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SiteMain } from "@/components/SiteFrame";
import OrganiserShell from "@/components/dashboard/OrganiserShell";
import { dismissSignOutNotice } from "@/lib/auth/sign-out-notice";
import { SignOutEverywhereError, type AuthContextValue } from "@/lib/auth/AuthContext";
import type { OrganiserRecord } from "@/lib/api/types";
import { isFullScreenOrganiserPath, ORGANISER_NAV, organiserCurrent, organiserSectionFor } from "@/lib/organiser-nav";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * The organiser area's frame and nav (Latte's dashboard frames: "Org / Sidebar" 807:16303, expanded or collapsed to
 * its » from 768px, the » opening it as a drawer below 1024px; the tab row on phones). jsdom has no CSS, so the side
 * panel and the phone's tabs are both in the document here; a browser shows one (e2e/organiser-shell.spec.ts checks
 * which at each width). The panel's toggle asks matchMedia whether it's 1024px or wider: jsdom has none, which reads
 * as wide; `setWide` fakes the width.
 */

let pathname = "/dashboard";
const push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push }) }));

type Organiser = Pick<OrganiserRecord, "organiserId" | "status" | "displayName" | "logoUrl">;
const APPROVED: Organiser = { organiserId: "org-1", status: "approved", displayName: "Here & Now Collective", logoUrl: "/logo?v=1" };
let organiser: Organiser | null = APPROVED;
let organiserLoading = false;
vi.mock("@/lib/auth/useOrganiser", () => ({
  useOrganiser: () => ({ loading: organiserLoading, organiser, error: null, refetch: vi.fn() }),
}));

// jsdom has no modal dialogs: give <dialog> what a browser would.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

beforeEach(() => {
  pathname = "/dashboard";
  organiser = APPROVED;
  organiserLoading = false;
  push.mockReset();
  setWide(true);
});

const realMatchMedia = window.matchMedia;
let wideNow = true;
const widthListeners = new Set<() => void>();
/** Fakes the window's width: wide (1024px and up) or not, telling the page as a resize would. */
function setWide(wide: boolean) {
  wideNow = wide;
  window.matchMedia = ((query: string) => ({
    media: query,
    get matches() {
      return wideNow;
    },
    addEventListener: (_type: string, listener: () => void) => widthListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => widthListeners.delete(listener),
  })) as unknown as typeof window.matchMedia;
  act(() => widthListeners.forEach((listener) => listener()));
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  dismissSignOutNotice();
  window.matchMedia = realMatchMedia;
  wideNow = true;
  widthListeners.clear();
});

function renderShell(path = "/dashboard", auth: AuthContextValue = fakeAuthValue()) {
  pathname = path;
  render(
    <FakeAuthProvider value={auth}>
      {/* The root layout's main, which holds the sign-out notice above the page. */}
      <SiteMain>
        <OrganiserShell>
          <div data-page="">
            <h1>Your events</h1>
          </div>
        </OrganiserShell>
      </SiteMain>
    </FakeAuthProvider>,
  );
}

function sidebar() {
  const element = document.querySelector<HTMLElement>("[data-organiser-sidebar]");
  if (!element) throw new Error("no sidebar");
  return element;
}

/** The side panel's one toggle (« / »), the same button in both states. */
function toggle() {
  const element = sidebar().querySelector<HTMLElement>("[data-dash-side-toggle]");
  if (!element) throw new Error("no toggle");
  return element;
}

/** The drawer (below 1024px), open or not: its content stays mounted so it can slide out. */
function drawerElement() {
  const element = document.querySelector<HTMLElement>("[data-organiser-drawer]");
  if (!element) throw new Error("no drawer");
  return element;
}

/** The links marked current in a nav: [name, aria-current]. */
function current(nav: HTMLElement) {
  return within(nav)
    .getAllByRole("link")
    .filter((link) => link.hasAttribute("aria-current"))
    .map((link) => [link.textContent, link.getAttribute("aria-current")]);
}

describe("organiser nav places", () => {
  it("are the built pages, in the FINAL frames' order (Overview, Events, Analytics, Attendees, Payouts, and Settings for the public profile)", () => {
    expect(ORGANISER_NAV.map((link) => [link.label, link.href])).toEqual([
      ["Overview", "/dashboard"],
      ["Events", "/dashboard/events"],
      ["Analytics", "/dashboard/analytics"],
      ["Attendees", "/dashboard/attendees"],
      ["Payouts", "/dashboard/payouts"],
      ["Settings", "/dashboard/profile"],
    ]);
  });

  it("map each page to its place", () => {
    expect(organiserSectionFor("/dashboard")).toBe("overview");
    expect(organiserSectionFor("/dashboard/")).toBe("overview");
    expect(organiserSectionFor("/dashboard/events")).toBe("events");
    expect(organiserSectionFor("/dashboard/new")).toBe("events");
    expect(organiserSectionFor("/dashboard/evt-1")).toBe("events");
    expect(organiserSectionFor("/dashboard/events/evt-1/orders")).toBe("events");
    expect(organiserSectionFor("/dashboard/events/evt-1/qr")).toBe("events");
    expect(organiserSectionFor("/dashboard/events/evt-1/qr/sign")).toBe("events");
    expect(organiserSectionFor("/dashboard/payouts")).toBe("payouts");
    expect(organiserSectionFor("/dashboard/profile")).toBe("profile");
    expect(organiserSectionFor("/dashboard/pro")).toBe("profile");
    expect(organiserSectionFor("/dashboard/promo")).toBe("events");
    expect(organiserSectionFor("/dashboard/analytics")).toBe("analytics");
    expect(organiserSectionFor("/dashboard/attendees")).toBe("attendees");
    expect(organiserSectionFor("/dashboard/events/x/analytics")).toBe("analytics");
    expect(organiserSectionFor("/dashboard/payouts-ish")).toBe("events");
    expect(organiserSectionFor("/admin")).toBeNull();
  });

  it("say page on a place's own page and true on a page inside it", () => {
    const [overview, events, analytics] = ORGANISER_NAV;
    expect(organiserCurrent(overview, "/dashboard")).toBe("page");
    expect(organiserCurrent(overview, "/dashboard/events")).toBe(false);
    expect(organiserCurrent(events, "/dashboard")).toBe(false);
    expect(organiserCurrent(events, "/dashboard/events")).toBe("page");
    expect(organiserCurrent(events, "/dashboard/evt-1")).toBe("true");
    expect(organiserCurrent(events, "/dashboard/events/evt-1/orders")).toBe("true");
    expect(organiserCurrent(analytics, "/dashboard/events/evt-1/analytics")).toBe("true");
    expect(organiserCurrent(analytics, "/dashboard")).toBe(false);
  });

  it("leave the door scanner, the seat-map editor and a new event's steps full-screen", () => {
    expect(isFullScreenOrganiserPath("/dashboard/evt-1/check-in")).toBe(true);
    expect(isFullScreenOrganiserPath("/dashboard/evt-1/seat-map")).toBe(true);
    expect(isFullScreenOrganiserPath("/dashboard/new")).toBe(true);
    expect(isFullScreenOrganiserPath("/dashboard/new/")).toBe(true);
    expect(isFullScreenOrganiserPath("/dashboard/events")).toBe(false);
    expect(isFullScreenOrganiserPath("/dashboard/evt-1")).toBe(false);
    expect(isFullScreenOrganiserPath("/dashboard/payouts")).toBe(false);
  });
});

describe("OrganiserShell — an approved organiser", () => {
  it("puts the page in the frame's main column, beside the side panel (one at every width from 768px; no rail)", () => {
    renderShell();
    const main = document.querySelector("[data-organiser-main]");
    expect(main).toContainElement(screen.getByRole("heading", { name: "Your events" }));
    const shell = document.querySelector("[data-organiser-shell]");
    expect(shell).toContainElement(sidebar());
    expect(document.querySelector("[data-organiser-rail]")).toBeNull();
    // The side panel from 768px, inside the white panel (its states are CSS: app/globals.css); the tabs on phones,
    // above the panel.
    expect(sidebar()).toHaveAttribute("data-dash-side", "inside");
    const tabs = document.querySelector("[data-organiser-tabs]");
    expect(tabs).toHaveClass("md:hidden");
    expect(document.querySelector("[data-organiser-body]")).not.toContainElement(tabs as HTMLElement);
  });

  it("the sidebar: an ink card with their initials tile, name and 'Organiser', «, the places, and an orange Log out", () => {
    organiser = { ...APPROVED, logoUrl: undefined };
    renderShell();
    const aside = sidebar();
    expect(aside.querySelector("[data-dash-side-card]")).toHaveAttribute("data-surface", "ink");
    expect(aside.tagName).toBe("ASIDE");
    expect(aside).toHaveAccessibleName("Organiser account");
    // "Here & Now Collective" → "H&N", as FINAL 807:11407's tile.
    expect(aside.querySelector('[data-organiser-mark="tile"]')).toHaveTextContent("H&N");
    expect(aside.querySelector('[data-organiser-mark="tile"]')).toHaveClass("size-12", "rounded-control", "bg-signal");
    expect(within(aside).getByText("Here & Now Collective")).toBeInTheDocument();
    expect(within(aside).getByRole("button", { name: "Hide organiser menu" })).toHaveAttribute("aria-expanded", "true");
    expect(within(aside).getByText("Organiser · Naarm")).toHaveClass("dash-mono-s");
    const nav = within(aside).getByRole("navigation", { name: "Organiser" });
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Events", "Analytics", "Attendees", "Payouts", "Settings"]);
    // Text only: no bullets or icons in the expanded sidebar.
    expect(nav.querySelector("svg")).toBeNull();
    const logOut = within(aside).getByRole("button", { name: "Log out" });
    expect(logOut).toHaveClass("text-signal");
  });

  it("shows their logo in the tile when they have one, and the initials if it fails", () => {
    organiser = { ...APPROVED, logoUrl: "/api/organisers/org-1/logo?v=3" };
    renderShell();
    const logo = sidebar().querySelector("img");
    if (!logo) throw new Error("no logo");
    expect(logo).toHaveAttribute("src", "/api/organisers/org-1/logo?v=3");
    expect(logo).toHaveAttribute("alt", "");
    fireEvent.error(logo);
    expect(sidebar().querySelector("img")).toBeNull();
    expect(sidebar().querySelector('[data-organiser-mark="tile"]')).toHaveTextContent("H&N");
  });

  it.each([
    ["/dashboard", "Overview", "page"],
    ["/dashboard/events", "Events", "page"],
    ["/dashboard/payouts", "Payouts", "page"],
    ["/dashboard/profile", "Settings", "page"],
    ["/dashboard/analytics", "Analytics", "page"],
    ["/dashboard/attendees", "Attendees", "page"],
    ["/dashboard/evt-1", "Events", "true"],
    ["/dashboard/events/evt-1/orders", "Events", "true"],
    ["/dashboard/events/evt-1/qr", "Events", "true"],
    ["/dashboard/events/evt-1/analytics", "Analytics", "true"],
  ])("at %s, %s is current (aria-current=%s) in the side panel, its drawer and the phone's tabs, and only it", (path, label, state) => {
    renderShell(path);
    const tabs = document.querySelector<HTMLElement>("[data-organiser-tabs]");
    if (!tabs) throw new Error("no tabs");
    expect(current(within(sidebar()).getByRole("navigation"))).toEqual([[label, state]]);
    expect(current(tabs)).toEqual([[label, state]]);
    // The current place is filled orange with black words, in the side panel and its drawer; only it.
    const sidebarLink = within(sidebar()).getByRole("link", { name: label });
    expect(sidebarLink).toHaveClass("bg-signal", "text-signal-foreground");
    expect(within(sidebar()).getAllByRole("link").filter((link) => link.classList.contains("bg-signal"))).toEqual([sidebarLink]);
    setWide(false);
    fireEvent.click(toggle());
    const drawer = screen.getByRole("dialog", { name: "Organiser menu" });
    expect(current(within(drawer).getByRole("navigation"))).toEqual([[label, state]]);
    const drawerLink = within(drawer).getByRole("link", { name: label });
    expect(within(drawer).getAllByRole("link").filter((link) => link.classList.contains("bg-signal"))).toEqual([drawerLink]);
    // The phone's tab: underlined.
    expect(within(tabs).getByRole("link", { name: label })).toHaveClass("border-foreground", "text-foreground");
  });

  it("when signing out everywhere fails: the side panel says so under Log out; still signed in", async () => {
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch")));
    const auth = fakeAuthValue({ signOut });
    renderShell("/dashboard", auth);
    const words = "Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.";

    fireEvent.click(within(sidebar()).getByRole("button", { name: "Log out" }));
    expect(await within(sidebar()).findByRole("alert")).toHaveTextContent(words);
    expect(push).not.toHaveBeenCalled();
    expect(within(sidebar()).getByRole("button", { name: "Log out" })).toBeInTheDocument();
    expect(within(sidebar()).getByRole("button", { name: "Sign out of this device only" })).toBeInTheDocument();

    // Its "Sign out of this device only": the person's own sign-out of this browser, then home.
    fireEvent.click(within(sidebar()).getByRole("button", { name: "Sign out of this device only" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(auth.signOutThisDevice).toHaveBeenCalledTimes(1);
  });

  it("the drawer's Log out failing: said under it, inside the drawer (the page behind is inert), not in the page's notice", async () => {
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch")));
    // jsdom has no scrollIntoView: record what's brought into view.
    const scrolled: { element: Element; options: unknown }[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element, options?: boolean | ScrollIntoViewOptions) {
      scrolled.push({ element: this, options });
    };
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    setWide(false);
    fireEvent.click(toggle());
    const drawer = screen.getByRole("dialog", { name: "Organiser menu" });
    fireEvent.click(within(drawer).getByRole("button", { name: "Log out" }));
    const message = await within(drawer).findByRole("alert");
    expect(message).toHaveTextContent("Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.");
    // At the drawer's foot, below the fold on a phone: brought into view, words and button.
    // The scroll runs in an effect after the alert renders: wait for it rather than racing it.
    await waitFor(() => expect(scrolled).toEqual([{ element: message.parentElement, options: { block: "nearest" } }]));
    Element.prototype.scrollIntoView = original;
    expect(within(drawer).getByRole("button", { name: "Sign out of this device only" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("Log out keeps its label (and size) while it works; it says it's logging out", async () => {
    let fail: (err: Error) => void = () => {};
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    const button = within(sidebar()).getByRole("button", { name: "Log out" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveTextContent("Logging out…");
    await act(async () => fail(new SignOutEverywhereError(new Error("Failed to fetch"))));
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).toHaveTextContent("Log out");
  });

  it("the sidebar's Log out says it's logging out, and a polite live region announces it (not a status, so a page's own stays the only one)", async () => {
    let fail: (err: Error) => void = () => {};
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    expect(within(sidebar()).queryByRole("status")).toBeNull();
    const status = sidebar().querySelector<HTMLElement>('[aria-live="polite"]');
    if (!status) throw new Error("No live region in the sidebar");
    expect(status).toHaveClass("sr-only");
    expect(status).toHaveTextContent("");
    const button = within(sidebar()).getByRole("button", { name: "Log out" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveTextContent("Logging out…");
    expect(status).toHaveTextContent("Logging out…");
    await act(async () => fail(new SignOutEverywhereError(new Error("Failed to fetch"))));
    expect(status).toHaveTextContent("");
    expect(button).toHaveTextContent("Log out");
  });

  it("the page column is the skip link's target (past the sidebar), not when there's no frame", () => {
    renderShell();
    const main = document.querySelector("[data-organiser-main]");
    expect(main).toHaveAttribute("data-skip-target");
    expect(main).toHaveAttribute("tabindex", "-1");
  });

  it("below 1024px » opens the same sidebar as a drawer; « closes it", () => {
    renderShell("/dashboard/payouts");
    setWide(false);
    // Below 1024px the panel is always its », whatever the desktop's choice: it opens the drawer.
    const expand = within(sidebar()).getByRole("button", { name: "Show organiser menu" });
    expect(expand).toBe(toggle());
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(expand);
    const drawer = screen.getByRole("dialog", { name: "Organiser menu" });
    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(drawer).toHaveAttribute("data-surface", "ink");
    expect(drawer).toHaveClass("w-66", "rounded-card");
    expect(drawer).toBe(drawerElement());
    expect(within(drawer).getByText("Here & Now Collective")).toBeInTheDocument();
    expect(current(within(drawer).getByRole("navigation", { name: "Organiser" }))).toEqual([["Payouts", "page"]]);
    // « is first, so it's where focus lands when the drawer opens.
    expect(within(drawer).getAllByRole("button")[0]).toHaveAccessibleName("Hide organiser menu");
    // The same sidebar as on a desktop: the tile, the orange current place and Log out.
    expect(drawer.querySelector('[data-organiser-mark="tile"]')).toBeInTheDocument();
    expect(within(drawer).getByRole("link", { name: "Payouts" })).toHaveClass("bg-signal");
    expect(within(drawer).getByRole("button", { name: "Log out" })).toHaveClass("text-signal");

    fireEvent.click(within(drawer).getByRole("button", { name: "Hide organiser menu" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(expand).toHaveAttribute("aria-expanded", "false");
    // The desktop's choice is left as it was.
    expect(localStorage.getItem("sheltuh:organiser-sidebar")).toBeNull();
  });

  it("the drawer open and the window widened past 1024px: it closes and the panel sits beside the page, expanded", () => {
    localStorage.setItem("sheltuh:organiser-sidebar", "collapsed");
    renderShell("/dashboard/events");
    setWide(false);
    fireEvent.click(toggle());
    expect(screen.getByRole("dialog", { name: "Organiser menu" })).toBeInTheDocument();
    setWide(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
    expect(toggle()).toHaveAccessibleName("Hide organiser menu");
    expect(toggle()).toHaveAttribute("aria-expanded", "true");
    expect(toggle()).not.toHaveAttribute("aria-haspopup");
  });

  it("the drawer closes when a place is chosen, and when the dialog closes itself (Escape)", () => {
    renderShell();
    setWide(false);
    fireEvent.click(toggle());
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Payouts" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(toggle());
    // What the browser does on Escape: the dialog closes and fires "close".
    const dialog = screen.getByRole("dialog");
    if (!(dialog instanceof HTMLDialogElement)) throw new Error("not a dialog");
    dialog.close();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it.each(["/dashboard/evt-1/check-in", "/dashboard/evt-1/seat-map", "/dashboard/new"])("%s is full-screen: no frame, no nav", (path) => {
    renderShell(path);
    expect(document.querySelector("[data-organiser-shell]")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Organiser" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Your events" })).toBeInTheDocument();
  });

  it("« collapses the desktop sidebar to a single » (FINAL 807:16303, State=Collapsed), remembered in this browser; » opens it; focus stays", async () => {
    renderShell("/dashboard/events");
    const button = within(sidebar()).getByRole("button", { name: "Hide organiser menu" });
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(button).not.toHaveAttribute("aria-haspopup");
    button.focus();
    fireEvent.click(button);
    expect(localStorage.getItem("sheltuh:organiser-sidebar")).toBe("collapsed");
    // The same panel, now only the black » (its card clipped to the button: app/globals.css).
    expect(sidebar()).toHaveAttribute("data-collapsed", "");
    const expand = within(sidebar()).getByRole("button", { name: "Show organiser menu" });
    expect(expand).toBe(button);
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand).toHaveFocus();
    // The card's contents stay mounted (CSS hides them, so they can fade out).
    expect(sidebar().querySelector("[data-dash-side-content]")).toHaveTextContent("Here & Now Collective");

    fireEvent.click(expand);
    expect(localStorage.getItem("sheltuh:organiser-sidebar")).toBe("expanded");
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
    expect(within(sidebar()).getByRole("button", { name: "Hide organiser menu" })).toHaveFocus();
    expect(current(within(sidebar()).getByRole("navigation", { name: "Organiser" }))).toEqual([["Events", "page"]]);
  });

  it("starts collapsed when this browser last collapsed it", () => {
    localStorage.setItem("sheltuh:organiser-sidebar", "collapsed");
    renderShell();
    expect(sidebar()).toHaveAttribute("data-collapsed", "");
    expect(within(sidebar()).getByRole("button", { name: "Show organiser menu" })).toHaveAttribute("aria-expanded", "false");
  });

  it("is the organiser layout's frame", async () => {
    const { default: DashboardLayout } = await import("@/app/dashboard/layout");
    pathname = "/dashboard/payouts";
    render(
      <FakeAuthProvider value={fakeAuthValue()}>
        <DashboardLayout params={Promise.resolve({})}>{<h1>Payouts</h1>}</DashboardLayout>
      </FakeAuthProvider>,
    );
    expect(document.querySelector("[data-organiser-main]")).toContainElement(screen.getByRole("heading", { name: "Payouts" }));
  });
});

describe("OrganiserShell — an approved organiser without a profile picture", () => {
  const NO_PICTURE: Organiser = { ...APPROVED, logoUrl: undefined };
  const wall = () => screen.queryByRole("heading", { level: 1, name: "Add your profile picture" });
  const tree = () => (
    <FakeAuthProvider value={fakeAuthValue()}>
      <OrganiserShell>
        <h1>Your events</h1>
      </OrganiserShell>
    </FakeAuthProvider>
  );

  it.each(["/dashboard", "/dashboard/new", "/dashboard/events", "/dashboard/evt-1", "/dashboard/evt-1/seat-map", "/dashboard/payouts", "/dashboard/settings"])(
    "%s is the picture field, not the page",
    (path) => {
      organiser = NO_PICTURE;
      renderShell(path);
      expect(wall()).toBeInTheDocument();
      expect(screen.getByLabelText(/^Profile picture or logo/, { selector: "input" })).toBeRequired();
      expect(screen.queryByRole("heading", { name: "Your events" })).toBeNull();
      expect(screen.queryByRole("link", { name: /later|skip/i })).toBeNull();
    },
  );

  it.each(["/dashboard/evt-1/check-in", "/dashboard/profile"])("%s opens without one", (path) => {
    organiser = NO_PICTURE;
    renderShell(path);
    expect(wall()).toBeNull();
    expect(screen.getByRole("heading", { name: "Your events" })).toBeInTheDocument();
  });

  it("opens the page once there's a picture", () => {
    organiser = NO_PICTURE;
    const { rerender } = render(tree());
    expect(wall()).toBeInTheDocument();
    organiser = APPROVED;
    rerender(tree());
    expect(wall()).toBeNull();
    expect(screen.getByRole("heading", { name: "Your events" })).toBeInTheDocument();
  });

  it("a page already open keeps its unsaved work if the picture is removed; the next page waits", () => {
    pathname = "/dashboard/evt-1";
    const { rerender } = render(tree());
    organiser = NO_PICTURE;
    rerender(tree());
    expect(wall()).toBeNull();
    pathname = "/dashboard/events";
    rerender(tree());
    expect(wall()).toBeInTheDocument();
  });

  it("someone whose application isn't approved sees the page's own words, not the picture field", () => {
    organiser = { ...NO_PICTURE, status: "pending" };
    renderShell("/dashboard");
    expect(wall()).toBeNull();
  });
});

describe("OrganiserShell — anyone else gets the page alone", () => {
  it.each<[string, () => AuthContextValue]>([
    ["signed out", () => fakeAuthValue({ status: "signed-out" })],
    ["still loading", () => fakeAuthValue({ status: "loading" })],
    ["the demo (accounts not configured)", () => fakeAuthValue({ configured: false })],
  ])("%s", (_, auth) => {
    organiser = null;
    renderShell("/dashboard", auth());
    expect(document.querySelector("[data-organiser-shell]")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Organiser" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Your events" })).toBeInTheDocument();
  });

  it.each<[string, Organiser | null]>([
    ["no application", null],
    ["an application still pending", { ...APPROVED, status: "pending" }],
    ["a rejected application", { ...APPROVED, status: "rejected" }],
  ])("signed in with %s", (_, record) => {
    organiser = record;
    renderShell();
    expect(document.querySelector("[data-organiser-shell]")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Organiser" })).toBeNull();
  });

  it("the page stays mounted when the frame arrives with the organiser's record (no lost state)", () => {
    const mounts = vi.fn();
    function Page() {
      useEffect(() => {
        mounts();
      }, []);
      return <h1>Your events</h1>;
    }
    organiser = null;
    organiserLoading = true;
    const auth = fakeAuthValue();
    const { rerender } = render(
      <FakeAuthProvider value={auth}>
        <OrganiserShell>
          <Page />
        </OrganiserShell>
      </FakeAuthProvider>,
    );
    expect(document.querySelector("[data-organiser-shell]")).toBeNull();
    organiser = APPROVED;
    organiserLoading = false;
    rerender(
      <FakeAuthProvider value={auth}>
        <OrganiserShell>
          <Page />
        </OrganiserShell>
      </FakeAuthProvider>,
    );
    expect(document.querySelector("[data-organiser-main]")).toContainElement(screen.getByRole("heading", { name: "Your events" }));
    expect(mounts).toHaveBeenCalledTimes(1);
  });

  it("a returning organiser keeps the frame (places, no name yet) while the record loads; no one else does", () => {
    localStorage.setItem("sheltuh:organiser-frame", "user-1");
    organiser = null;
    organiserLoading = true;
    renderShell("/dashboard", fakeAuthValue({ userId: "user-1" }));
    expect(document.querySelector("[data-organiser-shell]")).not.toBeNull();
    expect(within(sidebar()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Events", "Analytics", "Attendees", "Payouts", "Settings"]);
    expect(sidebar().querySelector("[data-organiser-mark]")).toHaveTextContent("");
    cleanup();
    renderShell("/dashboard", fakeAuthValue({ userId: "user-2" }));
    expect(document.querySelector("[data-organiser-shell]")).toBeNull();
    cleanup();
    // Once the record says they aren't approved (any more), the hint goes.
    organiserLoading = false;
    organiser = { ...APPROVED, status: "rejected" };
    renderShell("/dashboard", fakeAuthValue({ userId: "user-1" }));
    expect(document.querySelector("[data-organiser-shell]")).toBeNull();
    expect(localStorage.getItem("sheltuh:organiser-frame")).toBeNull();
  });

  it("an approved organiser is remembered for the next load (their user id only)", () => {
    localStorage.removeItem("sheltuh:organiser-frame");
    renderShell("/dashboard", fakeAuthValue({ userId: "user-9" }));
    expect(localStorage.getItem("sheltuh:organiser-frame")).toBe("user-9");
  });

  it("while the organiser's status loads", () => {
    organiser = null;
    organiserLoading = true;
    renderShell();
    expect(screen.queryByRole("navigation", { name: "Organiser" })).toBeNull();
  });
});
