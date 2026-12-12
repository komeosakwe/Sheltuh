// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SiteMain } from "@/components/SiteFrame";
import OrganiserShell from "@/components/dashboard/OrganiserShell";
import { dismissSignOutNotice } from "@/lib/auth/sign-out-notice";
import { SignOutEverywhereError, type AuthContextValue } from "@/lib/auth/AuthContext";
import type { OrganiserRecord } from "@/lib/api/types";
import { isFullScreenOrganiserPath, ORGANISER_NAV, organiserCurrent, organiserSectionFor } from "@/lib/organiser-nav";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

/**
 * The organiser area's frame and nav (Latte's dashboard frames: "Org / Sidebar" on a desktop, the
 * collapsed rail and its drawer below 1024px; organiser-dashboard plan OD-2). jsdom shows every
 * width at once (no Tailwind), so the desktop sidebar's nav and the rail's are both in the
 * document here; a browser shows one (e2e/organiser-shell.spec.ts checks which at each width).
 */

let pathname = "/dashboard";
const push = vi.fn();
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push }) }));

type Organiser = Pick<OrganiserRecord, "organiserId" | "status" | "displayName" | "logoUrl">;
const APPROVED: Organiser = { organiserId: "org-1", status: "approved", displayName: "Here & Now Collective" };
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
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  dismissSignOutNotice();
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

function rail() {
  const element = document.querySelector<HTMLElement>("[data-organiser-rail]");
  if (!element) throw new Error("no rail");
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
  it("are the built pages, in the frames' order (Overview, Events, the Orders slot's Analytics, Payouts, the Settings slot's Profile)", () => {
    expect(ORGANISER_NAV.map((link) => [link.label, link.href])).toEqual([
      ["Overview", "/dashboard"],
      ["Events", "/dashboard/events"],
      ["Analytics", "/dashboard/analytics"],
      ["Payouts", "/dashboard/payouts"],
      ["Profile", "/dashboard/profile"],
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
    expect(organiserSectionFor("/dashboard/analytics")).toBe("analytics");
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

  it("leave the door scanner and the seat-map editor full-screen", () => {
    expect(isFullScreenOrganiserPath("/dashboard/evt-1/check-in")).toBe(true);
    expect(isFullScreenOrganiserPath("/dashboard/evt-1/seat-map")).toBe(true);
    expect(isFullScreenOrganiserPath("/dashboard/evt-1")).toBe(false);
    expect(isFullScreenOrganiserPath("/dashboard/payouts")).toBe(false);
  });
});

describe("OrganiserShell — an approved organiser", () => {
  it("puts the page in the frame's main column, beside the sidebar and the rail", () => {
    renderShell();
    const main = document.querySelector("[data-organiser-main]");
    expect(main).toContainElement(screen.getByRole("heading", { name: "Your events" }));
    const shell = document.querySelector("[data-organiser-shell]");
    expect(shell).toContainElement(sidebar());
    expect(shell).toContainElement(rail());
    // Desktop only / tablet and phone only.
    expect(sidebar()).toHaveClass("hidden", "lg:flex");
    expect(rail()).toHaveClass("lg:hidden");
  });

  it("the sidebar (FINAL 807:16303): an ink column with their square initials tile, name and 'Organiser', «, the places, and an orange Log out", () => {
    renderShell();
    const aside = sidebar();
    expect(aside).toHaveAttribute("data-surface", "ink");
    expect(aside.tagName).toBe("ASIDE");
    expect(aside).toHaveAccessibleName("Organiser account");
    const tile = aside.querySelector('[data-organiser-mark="tile"]');
    expect(tile).toHaveTextContent("HC");
    expect(tile).toHaveClass("size-12", "rounded-control", "bg-signal");
    expect(tile).not.toHaveClass("rounded-full");
    expect(within(aside).getByText("Here & Now Collective")).toHaveClass("line-clamp-2");
    expect(within(aside).getByText("Organiser")).toHaveClass("font-mono");
    // « is in the header, before the places.
    const toggle = within(aside).getByRole("button", { name: "Organiser menu" });
    const nav = within(aside).getByRole("navigation", { name: "Organiser" });
    expect(toggle.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(nav).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Events", "Analytics", "Payouts", "Profile"]);
    // No bullets.
    expect(nav.querySelector(".rounded-full")).toBeNull();
    const logOut = within(aside).getByRole("button", { name: "Log out" });
    expect(logOut).toHaveClass("text-signal");
    expect(logOut).toHaveTextContent(/^Log out$/);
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
    expect(sidebar().querySelector('[data-organiser-mark="tile"]')).toHaveTextContent("HC");
  });

  it.each([
    ["/dashboard", "Overview", "page"],
    ["/dashboard/events", "Events", "page"],
    ["/dashboard/payouts", "Payouts", "page"],
    ["/dashboard/profile", "Profile", "page"],
    ["/dashboard/analytics", "Analytics", "page"],
    ["/dashboard/new", "Events", "true"],
    ["/dashboard/evt-1", "Events", "true"],
    ["/dashboard/events/evt-1/orders", "Events", "true"],
    ["/dashboard/events/evt-1/qr", "Events", "true"],
    ["/dashboard/events/evt-1/analytics", "Analytics", "true"],
  ])("at %s, %s is current (aria-current=%s) in both the sidebar and the rail, and only it", (path, label, state) => {
    renderShell(path);
    expect(current(within(sidebar()).getByRole("navigation"))).toEqual([[label, state]]);
    expect(current(within(rail()).getByRole("navigation"))).toEqual([[label, state]]);
    // The sidebar's current place: a full-width orange block with black words (outlined in forced colours, which
    // drop the fill); the others plain.
    expect(within(sidebar()).getByRole("link", { name: label })).toHaveClass(
      "w-full",
      "bg-signal",
      "text-signal-foreground",
      "forced-colors:outline",
      "forced-colors:outline-2",
    );
    expect(within(sidebar()).getAllByRole("link").filter((link) => link.classList.contains("forced-colors:outline"))).toHaveLength(1);
    expect(within(sidebar()).getAllByRole("link").filter((link) => link.classList.contains("bg-signal"))).toHaveLength(1);
    const railLink = within(rail()).getByRole("link", { name: label });
    expect(railLink).toHaveClass("bg-surface", "forced-colors:outline", "forced-colors:outline-2");
    expect(within(rail()).getAllByRole("link").filter((link) => link.classList.contains("forced-colors:outline"))).toEqual([railLink]);
    // The rail's orange dot, only on the current place.
    expect(within(rail()).getAllByRole("link").filter((link) => link.querySelector(".bg-signal"))).toEqual([railLink]);
  });

  it("the rail: each place an icon over its visible label, 56px, then Log out (labelled too)", async () => {
    const auth = fakeAuthValue();
    renderShell("/dashboard", auth);
    const aside = rail();
    expect(aside).toHaveAttribute("data-surface", "ink");
    expect(aside).toHaveAccessibleName("Organiser account");
    const links = within(within(aside).getByRole("navigation", { name: "Organiser" })).getAllByRole("link");
    expect(links.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("data-organiser-rail-item")])).toEqual([
      ["Overview", "/dashboard", "overview"],
      ["Events", "/dashboard/events", "events"],
      ["Analytics", "/dashboard/analytics", "analytics"],
      ["Payouts", "/dashboard/payouts", "payouts"],
      ["Profile", "/dashboard/profile", "profile"],
    ]);
    for (const link of links) {
      expect(link).toHaveClass("w-[56px]", "min-h-[56px]");
      expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
      // The label is shown, not only read.
      expect(within(link).getByText(link.textContent ?? "")).not.toHaveClass("sr-only");
    }
    // Hover and focus fill differently from the current place.
    expect(links[0]).toHaveClass("bg-surface");
    expect(links[0]).not.toHaveClass("hover:bg-surface-border");
    expect(links[1]).toHaveClass("hover:bg-surface-border", "focus-visible:bg-surface-border");
    fireEvent.click(within(aside).getByRole("button", { name: "Log out" }));
    expect(auth.signOut).toHaveBeenCalledWith();
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
  });

  it("when signing out everywhere fails: the sidebar says so under Log out, the rail in the page's notice; still signed in", async () => {
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch")));
    const auth = fakeAuthValue({ signOut });
    renderShell("/dashboard", auth);
    const words = "Couldn’t sign out everywhere. You’re still signed in on this device. Try again in a moment.";

    fireEvent.click(within(sidebar()).getByRole("button", { name: "Log out" }));
    expect(await within(sidebar()).findByRole("alert")).toHaveTextContent(words);
    expect(push).not.toHaveBeenCalled();
    expect(within(sidebar()).getByRole("button", { name: "Log out" })).toBeInTheDocument();
    expect(within(sidebar()).getByRole("button", { name: "Sign out of this device only" })).toBeInTheDocument();

    // The rail is too narrow for words: the page's sign-out notice says it, in the flow above the whole frame
    // (so never under or behind the rail), and the sidebar's words go (only the latest attempt's show).
    const railLogOut = within(rail()).getByRole("button", { name: "Log out" });
    railLogOut.focus();
    fireEvent.click(railLogOut);
    const notice = await screen.findByRole("region", { name: "Sign out" });
    expect(screen.getByRole("main")).toContainElement(notice);
    expect(notice.compareDocumentPosition(rail()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rail()).not.toContainElement(notice);
    expect(notice.className).not.toMatch(/\bfixed\b/);
    const message = within(notice).getByRole("alert");
    expect(message.tagName).toBe("P");
    expect(message).toHaveTextContent(words);
    expect(within(notice).getAllByRole("alert")).toHaveLength(1);
    await waitFor(() => expect(message).toHaveFocus());
    expect(within(sidebar()).queryByRole("alert")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    // Dismiss: focus back on the rail's Log out, which opened it.
    await act(async () => fireEvent.click(within(notice).getByRole("button", { name: "Dismiss" })));
    expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull();
    expect(railLogOut).toHaveFocus();
    expect(signOut).toHaveBeenCalledTimes(2);

    // Escape puts it away too, with focus back on Log out.
    railLogOut.focus();
    fireEvent.click(railLogOut);
    const escaped = await screen.findByRole("region", { name: "Sign out" });
    await waitFor(() => expect(within(escaped).getByRole("alert")).toHaveFocus());
    fireEvent.keyDown(within(escaped).getByRole("alert"), { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull();
    expect(railLogOut).toHaveFocus();

    // Its "Sign out of this device only": the person's own sign-out of this browser, then home.
    fireEvent.click(within(rail()).getByRole("button", { name: "Log out" }));
    const again = await screen.findByRole("region", { name: "Sign out" });
    fireEvent.click(within(again).getByRole("button", { name: "Sign out of this device only" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/"));
    expect(auth.signOutThisDevice).toHaveBeenCalledTimes(1);
  });

  it("the rail's 'still signed in' notice is the account's: device-only is for it, and the notice goes when another account signs in", async () => {
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch")));
    const a = fakeAuthValue({ userId: "user-a", signOut });
    renderShell("/dashboard", a);
    fireEvent.click(within(rail()).getByRole("button", { name: "Log out" }));
    const notice = await screen.findByRole("region", { name: "Sign out" });
    fireEvent.click(within(notice).getByRole("button", { name: "Sign out of this device only" }));
    await waitFor(() => expect(a.signOutThisDevice).toHaveBeenCalledExactlyOnceWith("user-a"));

    cleanup();
    let setAuth: (next: AuthContextValue) => void = () => {};
    function Switchable() {
      const [auth, set] = useState(a);
      useEffect(() => {
        setAuth = set;
      }, []);
      return (
        <FakeAuthProvider value={auth}>
          <SiteMain>
            <OrganiserShell>
              <h1>Your events</h1>
            </OrganiserShell>
          </SiteMain>
        </FakeAuthProvider>
      );
    }
    render(<Switchable />);
    fireEvent.click(within(rail()).getByRole("button", { name: "Log out" }));
    expect(await screen.findByRole("region", { name: "Sign out" })).toBeInTheDocument();
    act(() => setAuth({ ...a, userId: "user-b" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull());
  });

  it("the rail's Log out failing after another Log out has started: no page notice for it (only the latest attempt's)", async () => {
    let failRail: (err: Error) => void = () => {};
    const signOut = vi
      .fn<AuthContextValue["signOut"]>()
      .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (failRail = reject)))
      .mockImplementationOnce(() => new Promise<void>(() => {}));
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    fireEvent.click(within(rail()).getByRole("button", { name: "Log out" }));
    fireEvent.click(within(sidebar()).getByRole("button", { name: "Log out" }));
    expect(signOut).toHaveBeenCalledTimes(2);
    await act(async () => failRail(new SignOutEverywhereError(new Error("Failed to fetch"))));
    expect(screen.queryByRole("region", { name: "Sign out" })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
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
    fireEvent.click(within(rail()).getByRole("button", { name: "Show organiser menu" }));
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

  it("the rail's Log out keeps its label (and size) while it works; a status says it's logging out", async () => {
    let fail: (err: Error) => void = () => {};
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    const button = within(rail()).getByRole("button", { name: "Log out" });
    fireEvent.click(button);
    expect(button).toHaveAccessibleName("Log out");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(within(rail()).getByRole("status")).toHaveTextContent("Logging out…");
    await act(async () => fail(new SignOutEverywhereError(new Error("Failed to fetch"))));
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(within(rail()).getByRole("status")).toHaveTextContent("");
  });

  it("the sidebar's Log out says it's logging out, and a status announces it (as the rail's does)", async () => {
    let fail: (err: Error) => void = () => {};
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    const status = within(sidebar()).getByRole("status");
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

  it("» opens the full sidebar as a drawer; « closes it", () => {
    renderShell("/dashboard/payouts");
    const expand = within(rail()).getByRole("button", { name: "Show organiser menu" });
    expect(expand).toHaveAttribute("aria-expanded", "false");
    expect(expand).toHaveAttribute("aria-haspopup", "dialog");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(expand);
    const drawer = screen.getByRole("dialog", { name: "Organiser menu" });
    expect(expand).toHaveAttribute("aria-expanded", "true");
    expect(drawer).toHaveAttribute("data-surface", "ink");
    expect(drawer).toHaveClass("w-66");
    expect(within(drawer).getByText("Here & Now Collective")).toBeInTheDocument();
    expect(current(within(drawer).getByRole("navigation", { name: "Organiser" }))).toEqual([["Payouts", "page"]]);
    // « is first, so it's where focus lands when the drawer opens.
    expect(within(drawer).getAllByRole("button")[0]).toHaveAccessibleName("Hide organiser menu");
    // The same sidebar as on a desktop: the tile, the orange current place and Log out.
    expect(drawer.querySelector('[data-organiser-mark="tile"]')).toHaveTextContent("HC");
    expect(within(drawer).getByRole("link", { name: "Payouts" })).toHaveClass("bg-signal");
    expect(within(drawer).getByRole("button", { name: "Log out" })).toHaveClass("text-signal");

    fireEvent.click(within(drawer).getByRole("button", { name: "Hide organiser menu" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(expand).toHaveAttribute("aria-expanded", "false");
  });

  it("the drawer closes when a place is chosen, and when the dialog closes itself (Escape)", () => {
    renderShell();
    fireEvent.click(within(rail()).getByRole("button", { name: "Show organiser menu" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Payouts" }));
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(within(rail()).getByRole("button", { name: "Show organiser menu" }));
    // What the browser does on Escape: the dialog closes and fires "close".
    const dialog = screen.getByRole("dialog");
    if (!(dialog instanceof HTMLDialogElement)) throw new Error("not a dialog");
    dialog.close();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("« collapses the sidebar to a lone » (same button, focus kept), remembered in this browser; » brings it back", () => {
    renderShell();
    const toggle = within(sidebar()).getByRole("button", { name: "Organiser menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    // One name with the phone's drawer; the tooltip says what pressing it does, in the same words as the phone's.
    expect(toggle).toHaveAttribute("title", "Hide organiser menu");
    // It controls the places and Log out (not the sidebar it's in), which stay in the page, hidden, while collapsed.
    const places = sidebar().querySelector<HTMLElement>("[data-organiser-sidebar-places]");
    if (!places) throw new Error("no places");
    expect(places.id).not.toBe("");
    expect(toggle).toHaveAttribute("aria-controls", places.id);
    expect(sidebar()).not.toHaveAttribute("id");
    expect(places).not.toHaveAttribute("hidden");
    expect(places).toContainElement(within(sidebar()).getByRole("navigation", { name: "Organiser" }));
    expect(sidebar()).not.toHaveAttribute("data-collapsed");

    toggle.focus();
    fireEvent.click(toggle);
    expect(sidebar()).toHaveAttribute("data-collapsed");
    expect(localStorage.getItem("sheltuh:organiser-sidebar")).toBe("collapsed");
    // Only the button: no tile, name, places or Log out; no black column (the button is black itself).
    expect(within(sidebar()).getAllByRole("button")).toEqual([toggle]);
    expect(within(sidebar()).queryByRole("navigation")).toBeNull();
    expect(within(sidebar()).queryByText("Here & Now Collective")).toBeNull();
    expect(sidebar().querySelector("[data-organiser-mark]")).toBeNull();
    expect(sidebar()).not.toHaveAttribute("data-surface");
    expect(places).toHaveAttribute("hidden");
    expect(document.getElementById(places.id)).toBe(places);
    // Black in both themes, with an edge in the text colour so it shows on Dark's black panel.
    expect(toggle).toHaveClass("bg-ink", "text-paper", "border-control", "border-foreground");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(toggle).toHaveAttribute("title", "Show organiser menu");
    expect(toggle).toHaveAccessibleName("Organiser menu");
    expect(toggle).toHaveFocus();
    // The rail (below 1024px) is untouched.
    expect(within(rail()).getByRole("navigation", { name: "Organiser" })).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveFocus();
    expect(localStorage.getItem("sheltuh:organiser-sidebar")).toBe("expanded");
  });

  it("opens collapsed when this browser chose that before", () => {
    localStorage.setItem("sheltuh:organiser-sidebar", "collapsed");
    renderShell();
    expect(sidebar()).toHaveAttribute("data-collapsed");
    expect(within(sidebar()).getByRole("button", { name: "Organiser menu" })).toHaveAttribute("aria-expanded", "false");
  });

  it("with Log out's failure showing, « still collapses it, and the failure is put away", async () => {
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockRejectedValue(new SignOutEverywhereError(new Error("Failed to fetch")));
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    fireEvent.click(within(sidebar()).getByRole("button", { name: "Log out" }));
    expect(await within(sidebar()).findByRole("alert")).toBeInTheDocument();
    const toggle = within(sidebar()).getByRole("button", { name: "Organiser menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle);
    expect(sidebar()).toHaveAttribute("data-collapsed");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(localStorage.getItem("sheltuh:organiser-sidebar")).toBe("collapsed");
    // Expanded again, the failure has gone (it was put away, not just hidden).
    fireEvent.click(toggle);
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
    expect(within(sidebar()).queryByRole("alert")).toBeNull();
    expect(within(sidebar()).getByRole("button", { name: "Log out" })).toBeInTheDocument();
  });

  it("collapsed before Log out failed: it comes back out to say why, and « collapses it again", async () => {
    let fail: (err: Error) => void = () => {};
    const signOut = vi.fn<AuthContextValue["signOut"]>().mockImplementationOnce(() => new Promise<void>((_resolve, reject) => (fail = reject)));
    renderShell("/dashboard", fakeAuthValue({ signOut }));
    fireEvent.click(within(sidebar()).getByRole("button", { name: "Log out" }));
    const toggle = within(sidebar()).getByRole("button", { name: "Organiser menu" });
    fireEvent.click(toggle);
    expect(sidebar()).toHaveAttribute("data-collapsed");
    await act(async () => fail(new SignOutEverywhereError(new Error("Failed to fetch"))));
    expect(sidebar()).not.toHaveAttribute("data-collapsed");
    expect(within(sidebar()).getByRole("alert")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(sidebar()).toHaveAttribute("data-collapsed");
    expect(localStorage.getItem("sheltuh:organiser-sidebar")).toBe("collapsed");
    expect(within(sidebar()).queryByRole("alert")).toBeNull();
  });

  it("without storage (blocked), collapsing still works for the page", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      renderShell();
      const toggle = within(sidebar()).getByRole("button", { name: "Organiser menu" });
      fireEvent.click(toggle);
      expect(sidebar()).toHaveAttribute("data-collapsed");
      fireEvent.click(toggle);
      expect(sidebar()).not.toHaveAttribute("data-collapsed");
    } finally {
      getItem.mockRestore();
      setItem.mockRestore();
    }
  });

  it.each(["/dashboard/evt-1/check-in", "/dashboard/evt-1/seat-map"])("%s is full-screen: no frame, no nav", (path) => {
    renderShell(path);
    expect(document.querySelector("[data-organiser-shell]")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Organiser" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Your events" })).toBeInTheDocument();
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
    expect(within(sidebar()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Overview", "Events", "Analytics", "Payouts", "Profile"]);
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
