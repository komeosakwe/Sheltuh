// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import Nav from "@/components/Nav";
import { NavAccountProvider } from "@/components/nav/useNavAccount";
import type { AuthContextValue } from "@/lib/auth/AuthContext";
import { fakeAuthValue, FakeAuthProvider } from "./test-utils/fakeAuth";

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  pathname = "/";
});

function renderNav(auth: AuthContextValue) {
  const result = render(
    <FakeAuthProvider value={auth}>
      <NavAccountProvider>
        <Nav />
      </NavAccountProvider>
    </FakeAuthProvider>,
  );
  const menu = result.container.querySelector<HTMLElement>("#site-menu");
  if (!menu) throw new Error("site menu not rendered");
  return { ...result, menu };
}

/** jsdom has no Popover API: fire the `toggle` event a browser would. */
function fireToggle(menu: HTMLElement, newState: "open" | "closed") {
  act(() => {
    menu.dispatchEvent(Object.assign(new Event("toggle"), { newState, oldState: newState === "open" ? "closed" : "open" }));
  });
}

/** The closed popover is display:none, so its links are looked up with `hidden: true`. */
function linkHrefs(container: HTMLElement) {
  return within(container)
    .getAllByRole("link", { hidden: true })
    .map((link) => [link.getAttribute("aria-label") ?? link.textContent, link.getAttribute("href")]);
}

/** The header's one row (logo, the Primary nav with the places, search and account area, then Menu below lg). */
function headerRow(container: HTMLElement) {
  const bar = container.querySelector<HTMLElement>("[data-header-row]");
  if (!bar) throw new Error("header row not rendered");
  return bar;
}

/** A container's links, leaving out the header search's own (its closed location panel's Privacy link). */
function rowLinkHrefs(container: HTMLElement) {
  return within(container)
    .getAllByRole("link", { hidden: true })
    .filter((link) => !link.closest("[role='search']"))
    .map((link) => [link.getAttribute("aria-label") ?? link.textContent, link.getAttribute("href")]);
}

const PLACES = [
  ["Discover", "/"],
  ["Nearby", "/map"],
  ["Community", "/community"],
];

describe("Nav — phone menu", () => {
  it("is a popover invoked by the Menu button, next to the search button (the home included)", () => {
    for (const path of ["/", "/events"]) {
      pathname = path;
      const { menu, container } = renderNav(fakeAuthValue({ status: "signed-out", configured: true }));
      expect(menu).toHaveAttribute("popover", "auto");
      const button = screen.getByRole("button", { name: "Menu" });
      expect(button).toHaveAttribute("popovertarget", "site-menu");
      const search = within(headerRow(container)).getByRole("button", { name: "Search events" });
      expect(search.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      cleanup();
    }
  });

  it("offers the three places, For organisers (outlined) right under them, then Sign in (orange), as 56px buttons, when signed out", () => {
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out", configured: true }));
    expect(linkHrefs(menu)).toEqual([...PLACES, ["For organisers", "/organisers"], ["Sign in", "/login"]]);
    // The "Menu drawer / Mobile" board (navigation-search.md §5.3): Sign in orange, no rule above the pair.
    const signIn = within(menu).getByRole("link", { name: "Sign in", hidden: true });
    expect(signIn).toHaveClass("btn", "btn-signal", "btn-lg", "w-full");
    expect(signIn).not.toHaveClass("btn-solid");
    expect(within(menu).getByRole("link", { name: "For organisers", hidden: true })).toHaveClass("btn", "btn-outline", "btn-lg", "w-full");
    // Right under For organisers, 32px down, not pushed to the drawer's foot.
    expect(signIn.parentElement).toHaveClass("pt-8", "gap-4");
    expect(signIn.parentElement).not.toHaveClass("mt-auto");
    expect(signIn.parentElement?.className).not.toMatch(/border-t/);
  });

  it("sets the three places in Label/Menu (40px Instrument Sans Bold) on a 72px pitch, the dots left of the word", () => {
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    for (const [name] of PLACES) {
      const link = within(menu).getByRole("link", { name, hidden: true });
      expect(link).toHaveClass("label-menu", "umlaut", "umlaut-side", "py-3", "pl-10");
      expect(link).not.toHaveClass("display-m");
    }
    expect(within(menu).getByRole("link", { name: "Discover", hidden: true }).closest("ul")?.className).not.toMatch(/gap-/);
    // No rule between the bar and the drawer.
    expect(menu.className).not.toMatch(/border-t/);
  });

  it("offers Sign in in demo mode (accounts not configured)", () => {
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out", configured: false }));
    expect(within(menu).getByRole("link", { name: "Sign in", hidden: true })).toHaveAttribute("href", "/login");
  });

  it("signed in (an admin): For organisers under the places, then who's signed in, My tickets, Saved, Messages, Your events and Admin", () => {
    const { menu } = renderNav(fakeAuthValue({ isAdmin: true }));
    expect(linkHrefs(menu)).toEqual([
      ...PLACES,
      ["For organisers", "/organisers"],
      // The profile isn't loaded in this test (no API): its email and the place to edit the profile.
      ["organiser@example.com, view profile", "/profile"],
      ["My tickets", "/tickets"],
      ["Saved", "/saved"],
      ["Messages", "/messages"],
      ["Your events", "/dashboard"],
      ["Admin", "/admin"],
    ]);
    // No Account row (the identity link replaces it) and no sign out (it's on /account).
    expect(within(menu).queryByRole("link", { name: "Account", hidden: true })).toBeNull();
    expect(within(menu).queryByRole("button", { name: /Sign out|Log out/, hidden: true })).toBeNull();
    // 64px rows (Label/Nav, 18px) with a hairline above each, no counts (the board draws none), and For organisers outlined.
    for (const name of ["My tickets", "Saved", "Messages"]) {
      const row = within(menu).getByRole("link", { name, hidden: true });
      expect(row).toHaveClass("min-h-16", "label-nav");
      expect(row.parentElement).toHaveClass("border-t", "border-surface-border");
      expect(row.querySelector("[data-unread-badge], [data-menu-count]")).toBeNull();
    }
    expect(within(menu).getByRole("link", { name: "For organisers", hidden: true })).toHaveClass("btn", "btn-outline", "btn-lg", "w-full");
  });

  it("the sales role: Sales (the sales tracker) where an admin has Admin, and no Admin", () => {
    const { menu } = renderNav(fakeAuthValue({ isSales: true }));
    expect(within(menu).getByRole("link", { name: "Sales", hidden: true })).toHaveAttribute("href", "/admin/sales");
    expect(within(menu).queryByRole("link", { name: "Admin", hidden: true })).not.toBeInTheDocument();
    const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
    expect(within(desktopNav).getByRole("link", { name: "Sales" })).toHaveAttribute("href", "/admin/sales");
    expect(within(desktopNav).queryByRole("link", { name: "Admin" })).toBeNull();
  });

  it("hides Admin from a signed-in organiser", () => {
    const { menu } = renderNav(fakeAuthValue({ isAdmin: false }));
    expect(within(menu).queryByRole("link", { name: "Admin", hidden: true })).not.toBeInTheDocument();
    expect(within(menu).queryByRole("link", { name: "Sales", hidden: true })).not.toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Your events", hidden: true })).toBeInTheDocument();
  });

  it("shows the loading placeholder while auth resolves", () => {
    const { menu } = renderNav(fakeAuthValue({ status: "loading" }));
    expect(within(menu).getByText("…")).toBeInTheDocument();
    expect(within(menu).queryByRole("link", { name: "Sign in", hidden: true })).not.toBeInTheDocument();
  });

  it("marks the current page in the menu: Nearby on /map", () => {
    pathname = "/map";
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    expect(within(menu).getByRole("link", { name: "Nearby", hidden: true })).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByRole("link", { name: "Discover", hidden: true })).not.toHaveAttribute("aria-current");
    expect(within(menu).getByRole("link", { name: "Community", hidden: true })).not.toHaveAttribute("aria-current");
  });

  // Community is its own page (redesign PR 3), no longer the home's #find-your-people.
  it("marks Community as the current page on /community, in the menu and the desktop row", () => {
    pathname = "/community";
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    expect(within(menu).getByRole("link", { name: "Community", hidden: true })).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByRole("link", { name: "Discover", hidden: true })).not.toHaveAttribute("aria-current");
    const row = screen.getByRole("navigation", { name: "Primary" });
    const community = within(row).getByRole("link", { name: "Community" });
    expect(community).toHaveAttribute("href", "/community");
    expect(community).toHaveAttribute("aria-current", "page");
    // No in-page jump target any more: nothing links to the home's section.
    expect(document.querySelector("a[href*='#find-your-people']")).toBeNull();
  });

  it("marks Discover as the current section on an event's page, /events, the Australia pages and the city pages", () => {
    for (const path of ["/events/neon-static", "/events", "/art", "/live-music", "/free", "/melbourne", "/perth/free"]) {
      pathname = path;
      const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
      expect(within(menu).getByRole("link", { name: "Discover", hidden: true })).toHaveAttribute("aria-current", "true");
      expect(within(menu).getByRole("link", { name: "Nearby", hidden: true })).not.toHaveAttribute("aria-current");
      cleanup();
    }
  });

  it("relabels the button and focuses the first link when opened, and resets on close", () => {
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    fireToggle(menu, "open");
    expect(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Discover", hidden: true })).toHaveFocus();
    fireToggle(menu, "closed");
    expect(screen.getByRole("button", { name: "Menu" })).toBeInTheDocument();
  });

  it("makes the page's main and footer inert while open, and live again on close", () => {
    const main = document.createElement("main");
    const footer = document.createElement("footer");
    document.body.append(main, footer);
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    const header = screen.getByRole("banner");

    fireToggle(menu, "open");
    expect(main).toHaveAttribute("inert");
    expect(footer).toHaveAttribute("inert");
    // The header holds the menu and its Close button: never inert.
    expect(header).not.toHaveAttribute("inert");
    expect(menu.closest("[inert]")).toBeNull();

    fireToggle(menu, "closed");
    expect(main).not.toHaveAttribute("inert");
    expect(footer).not.toHaveAttribute("inert");
    main.remove();
    footer.remove();
  });

  it("never leaves the page inert after it unmounts with the menu open", () => {
    const main = document.createElement("main");
    const footer = document.createElement("footer");
    document.body.append(main, footer);
    const { menu, unmount } = renderNav(fakeAuthValue({ status: "signed-out" }));
    fireToggle(menu, "open");
    expect(main).toHaveAttribute("inert");
    unmount();
    expect(main).not.toHaveAttribute("inert");
    expect(footer).not.toHaveAttribute("inert");
    main.remove();
    footer.remove();
  });

  it("closes after an action inside the menu (a link to the page already showing included)", () => {
    const { menu } = renderNav(fakeAuthValue());
    const hidePopover = vi.fn();
    menu.hidePopover = hidePopover;
    for (const name of ["Saved", "Community"]) {
      hidePopover.mockClear();
      const link = within(menu).getByRole("link", { name, hidden: true });
      // Keep jsdom from attempting the navigation; the click still bubbles to the menu.
      link.addEventListener("click", (event) => event.preventDefault());
      fireEvent.click(link);
      expect(hidePopover).toHaveBeenCalled();
    }
  });

  it("closes the menu and scrolls to the top when the logo is clicked on the home", () => {
    const { menu } = renderNav(fakeAuthValue());
    const hidePopover = vi.fn();
    menu.hidePopover = hidePopover;
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as unknown as typeof window.scrollTo;
    for (const logo of screen.getAllByRole("link", { name: "Sheltuh home", hidden: true })) {
      hidePopover.mockClear();
      scrollTo.mockClear();
      fireEvent.click(logo);
      expect(hidePopover).toHaveBeenCalled();
      expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
    }
  });

  it("has no theme switch: it's in the footer only (the rules' Navigation board)", () => {
    const { container } = renderNav(fakeAuthValue({ status: "signed-out", configured: true }));
    expect(screen.queryByRole("group", { name: "Theme", hidden: true })).toBeNull();
    expect(container.querySelector("[data-theme-switch]")).toBeNull();
  });

  it("closes when keyboard focus leaves the menu for the page", () => {
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    const hidePopover = vi.fn();
    menu.hidePopover = hidePopover;
    const discover = within(menu).getByRole("link", { name: "Discover", hidden: true });
    const nearby = within(menu).getByRole("link", { name: "Nearby", hidden: true });
    fireEvent.focusOut(discover, { relatedTarget: nearby });
    fireEvent.focusOut(nearby, { relatedTarget: screen.getByRole("button", { name: "Menu" }) });
    expect(hidePopover).not.toHaveBeenCalled();
    const outside = document.createElement("button");
    document.body.append(outside);
    fireEvent.focusOut(nearby, { relatedTarget: outside });
    expect(hidePopover).toHaveBeenCalledTimes(1);
    outside.remove();
  });
});

describe("Nav — desktop row", () => {
  it("signed in: Admin and For organisers (outlined nav buttons), Messages and the avatar button (Account), which opens the avatar menu", () => {
    renderNav(fakeAuthValue({ isAdmin: true }));
    const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
    // The row's own links (the avatar menu's are in the closed popover).
    const rowLinks = within(desktopNav)
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")]);
    // Latte's admin "Header" (807:10904): Admin first, then For organisers, Messages and the avatar.
    expect(rowLinks).toEqual([...PLACES, ["Admin", "/admin"], ["For organisers", "/organisers"], ["Messages", "/messages"]]);
    // navigation-search.md §5.1: For organisers is the outlined nav button signed in too; Admin is one as well (1201),
    // which stays outlined when current (data-outline-current).
    expect(within(desktopNav).getByRole("link", { name: "For organisers" })).toHaveClass("umlaut", "nav-button");
    const admin = within(desktopNav).getByRole("link", { name: "Admin" });
    expect(admin).toHaveClass("umlaut", "nav-button");
    expect(admin).toHaveAttribute("data-outline-current");
    // Latte's 1201 frames: Messages is outlined (nav-outline: no fill, a grey stroke), not the old filled chip.
    const messages = within(desktopNav).getByRole("link", { name: "Messages" });
    expect(messages).toHaveClass("umlaut", "nav-outline");
    expect(messages).not.toHaveClass("nav-chip");
    const avatar = within(desktopNav).getByRole("button", { name: "Account" });
    expect(avatar).toHaveAttribute("popovertarget", "account-menu");
    expect(avatar).toHaveAttribute("aria-controls", "account-menu");
    expect(avatar).toHaveAttribute("aria-expanded", "false");
    expect(within(desktopNav).queryByRole("link", { name: "Account" })).toBeNull();
    // The avatar menu sits in the ink header's DOM, so it's put back on the page's theme (it looks as before).
    const panel = document.getElementById("account-menu");
    expect(panel).toHaveAttribute("data-surface", "page");
    expect(panel?.parentElement?.closest("[data-surface]")).toBe(document.querySelector("header"));
  });

  it("signed out: Sign in, then the For organisers nav button", () => {
    pathname = "/events";
    renderNav(fakeAuthValue({ status: "signed-out" }));
    const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
    expect(desktopNav.closest("#site-menu")).toBeNull();
    expect(rowLinkHrefs(desktopNav)).toEqual([...PLACES, ["Sign in", "/login"], ["For organisers", "/organisers"]]);
    // The 1201 frames: Label/Nav 18 Medium with the header's 20 × 6 dots (umlaut-nav), as the places.
    expect(within(desktopNav).getByRole("link", { name: "Sign in" })).toHaveClass("umlaut", "umlaut-nav", "label-header");
    expect(within(desktopNav).getByRole("link", { name: "For organisers" })).toHaveClass("umlaut", "nav-button");
  });

  it("sets the three places as nav items: Label/Nav 18 Medium with the umlaut, Discover current on the home", () => {
    renderNav(fakeAuthValue({ status: "signed-out" }));
    const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
    for (const [name] of PLACES) {
      expect(within(desktopNav).getByRole("link", { name })).toHaveClass("umlaut", "umlaut-nav", "label-header", "min-h-11", "lg-fine:min-h-10");
      expect(within(desktopNav).getByRole("link", { name })).not.toHaveClass("label-nav");
    }
    expect(within(desktopNav).getByRole("link", { name: "Discover" })).toHaveAttribute("aria-current", "page");
  });

  it("the avatar is the round 40px avatar (the cream circle until there's a photo), with no initial or caret: the button is named Account", () => {
    renderNav(fakeAuthValue({ email: "latte@example.com" }));
    const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
    const avatar = within(desktopNav).getByRole("button", { name: "Account" });
    expect(avatar).toHaveAttribute("type", "button");
    expect(avatar).toHaveClass("umlaut", "nav-avatar", "rounded-full");
    // Latte's 1201 frames: the member's photo in a circle, no initial and no caret. The profile isn't loaded in this
    // test (no API), so it's the board's cream placeholder circle, decorative.
    expect(avatar).toHaveTextContent(/^$/);
    expect(avatar.querySelector("svg")).toBeNull();
    const circle = avatar.querySelector("[data-avatar-placeholder]");
    expect(circle).toHaveAttribute("aria-hidden", "true");
    expect(circle).toHaveClass("size-10", "rounded-full", "bg-avatar-placeholder");
    expect(avatar.children).toHaveLength(1);
  });

  it("keeps the avatar's dots on a page from its menu (Settings on /account), and marks For organisers on its page and the application, never on an organiser's profile", () => {
    pathname = "/account";
    renderNav(fakeAuthValue());
    const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
    expect(within(desktopNav).getByRole("button", { name: "Account" })).toHaveAttribute("data-current", "");
    expect(screen.getByRole("link", { name: "Settings", hidden: true })).toHaveAttribute("aria-current", "page");
    for (const link of screen.getAllByRole("link", { name: "Your events", hidden: true })) expect(link).not.toHaveAttribute("aria-current");
    cleanup();
    pathname = "/events";
    renderNav(fakeAuthValue());
    expect(screen.getAllByRole("navigation", { name: "Primary" })[0].querySelector("[data-header-avatar]")).not.toHaveAttribute("data-current");
    cleanup();
    // The For organisers page itself: "page"; the application, part of the same place: "true"; an organiser's own
    // public page (/organisers/{id}) isn't either.
    for (const [path, current] of [
      ["/organisers", "page"],
      ["/organisers/", "page"],
      ["/organisers/apply", "true"],
      ["/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11", null],
      ["/organisers/join", null],
    ] as const) {
      pathname = path;
      renderNav(fakeAuthValue({ status: "signed-out" }));
      for (const link of screen.getAllByRole("link", { name: "For organisers", hidden: true })) {
        if (current) expect(link).toHaveAttribute("aria-current", current);
        else expect(link).not.toHaveAttribute("aria-current");
      }
      cleanup();
    }
  });
});

describe("Nav — what left the header", () => {
  it("has no Saved heart and no Create profile, in any auth state", () => {
    pathname = "/events";
    for (const auth of [fakeAuthValue({ status: "signed-out" }), fakeAuthValue(), fakeAuthValue({ configured: false, status: "signed-out" })]) {
      const { container } = renderNav(auth);
      expect(within(headerRow(container)).queryByRole("link", { name: /^Saved/ })).toBeNull();
      expect(screen.queryByRole("link", { name: /Create profile/, hidden: true })).toBeNull();
      cleanup();
    }
  });
});

// The 1203 frames' "Header search": in the header on every page but those with a search of their own.
describe("Nav — the header search", () => {
  it("is the search icon (SearchBar inHeader) inside the Primary nav, between the places and the account area, at every width (from lg it grows into the 1203 frames' bar)", () => {
    for (const path of ["/", "/events", "/events/neon-static", "/community"]) {
      pathname = path;
      const { container } = renderNav(fakeAuthValue({ status: "signed-out" }));
      const search = screen.getByRole("search", { name: "Search events" });
      expect(search).toHaveAttribute("data-header-search");
      expect(search).toHaveAttribute("action", "/search");
      const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
      expect(desktopNav.contains(search)).toBe(true);
      const places = desktopNav.querySelector("[data-header-places]") as HTMLElement;
      const account = desktopNav.querySelector("[data-header-account]") as HTMLElement;
      expect(places.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(search.compareDocumentPosition(account) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // At the slot's right edge, before the account area, at every width (the owner's call, Dec 2026).
      expect(search.parentElement).toHaveAttribute("data-header-search-slot");
      expect(search.parentElement).toHaveClass("flex-1", "justify-end");
      expect(search.parentElement?.className).not.toMatch(/\bhidden\b/);
      // One icon: below lg it opens the sheet; from lg (a 44px button, 40px with a fine pointer: brand-supplement.md §1.4)
      // it grows into the bar, which the sheet is there.
      expect(within(search).getByRole("button", { name: "Search events" })).toHaveClass("lg:size-11", "lg-fine:size-10");
      expect(search.querySelector("[data-search-sheet]")).toHaveClass("lg:contents");
      // One search per page.
      expect(within(headerRow(container)).getAllByRole("search")).toHaveLength(1);
      cleanup();
    }
  });

  it("leaves the header on /search and Nearby, which have their own", () => {
    for (const path of ["/search", "/map", "/map/list"]) {
      pathname = path;
      renderNav(fakeAuthValue({ status: "signed-out" }));
      expect(screen.queryByRole("search")).toBeNull();
      expect(screen.queryByRole("button", { name: "Search events" })).toBeNull();
      expect(document.querySelector("header a[href='/search']")).toBeNull();
      cleanup();
    }
  });
});

describe("Nav — header", () => {
  it("is black at every width in both themes (an ink section, as the footer), one 64px row, with its 1px rule drawn inside it: #a3a09a from lg (white in the admin), Dark-only below lg, never on the home", () => {
    pathname = "/events";
    const { container, menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    const header = container.querySelector("header");
    // The owner's call (22 Nov 2026, replacing Q1's theme-following desktop row): the whole header is ink, like the
    // footer, so the desktop row and the phone bar are black in Light and Dark; the drawer is ink in its own right.
    expect(header).toHaveAttribute("data-surface", "ink");
    expect(header?.className).not.toMatch(/\bbg-(?:header|background|card)\b/);
    expect(headerRow(container).closest("[data-surface]")).toBe(header);
    expect(menu).toHaveAttribute("data-surface", "ink");
    const [primary] = screen.getAllByRole("navigation", { name: "Primary" });
    expect(primary.closest("[data-surface]")).toBe(header);
    // The rule is an ::after inside the header, so it never adds to --header-h. From lg, the 1201 "Site header"'s
    // foot rule in text/secondary (ink's --muted, #a3a09a) in both themes; below lg ("Header / Mobile" draws none)
    // Dark only (black bar on the black page), in ink's --surface-border (#333).
    expect(header).toHaveClass("after:absolute", "after:bottom-0", "after:h-px", "after:hidden", "after:bg-surface-border", "dark:after:block", "lg:after:block", "lg:after:bg-muted");
    expect(header).not.toHaveClass("lg:after:bg-foreground");
    expect(header?.className).not.toMatch(/(?:^|\s)(?:dark:)?border-b\b/);
    // The 1203 dev notes' 64px at every width, 64px in from 1280px, 32px at 768–1279px, 16px on phones.
    const row = headerRow(container);
    expect(row).toHaveClass("h-16", "pl-4", "md:pl-8", "lg:px-8", "xl:px-16");
    expect(row.className).not.toMatch(/h-25|h-23/);
    const [desktopNav] = screen.getAllByRole("navigation", { name: "Primary" });
    expect(desktopNav.parentElement).toBe(row);
    // The wordmark: 89px wide (the 1201 frames' logo) and white from 1024px.
    expect(row.querySelector("svg")).toHaveClass("lg:w-[5.5625rem]", "lg:h-auto", "lg:text-foreground");
    expect(document.querySelectorAll("header [data-header-row]")).toHaveLength(1);
    cleanup();
    // In the admin (807:10904) the rule is white.
    pathname = "/admin";
    expect(renderNav(fakeAuthValue({ status: "signed-out" })).container.querySelector("header")).toHaveClass("lg:after:block", "lg:after:bg-foreground");
    cleanup();
    // On the home, header, gaps and page are one area (the 1203 frames): no rule at any width.
    pathname = "/";
    const home = renderNav(fakeAuthValue({ status: "signed-out" })).container.querySelector("header");
    expect(home).not.toHaveClass("dark:after:block");
    expect(home).not.toHaveClass("lg:after:block");
  });

  // The 1203 frames draw one 64px header: it no longer tightens once the page has scrolled.
  it("has no scrolled state: no sentinel, no data-scrolled, and --header-h's 64px at every width", () => {
    const { container } = renderNav(fakeAuthValue({ status: "signed-out" }));
    expect(container.querySelector("[data-header-sentinel]")).toBeNull();
    expect(container.querySelector("header")).not.toHaveAttribute("data-scrolled");
    expect(container.innerHTML).not.toMatch(/group-data-scrolled|data-scrolled:/);
  });

  it("gives the phone bar's controls 40 × 48px targets and the orange wordmark, 19px tall (the Header / Mobile board)", () => {
    pathname = "/events";
    const { container } = renderNav(fakeAuthValue({ status: "signed-out" }));
    const bar = headerRow(container);
    const logo = within(bar).getByRole("link", { name: "Sheltuh home" });
    expect(logo).toHaveClass("h-12");
    expect(logo.querySelector("svg")).toHaveClass("h-4.75", "text-signal");
    // Below 1024px the row shows the logo, the search icon and Menu (the places and account area are lg:flex).
    const search = within(bar).getByRole("button", { name: "Search events" });
    const menu = screen.getByRole("button", { name: "Menu" });
    // 44px wide at least (brand-supplement.md §1.4).
    for (const control of [search, menu]) expect(control).toHaveClass("h-12", "w-11");
    // The bare icon (the frames' "Icon/Search"), kept from lg, where it grows into the header's search bar.
    expect(search.closest("[role='search']")?.parentElement).toHaveAttribute("data-header-search-slot");
    expect(menu).toHaveClass("lg:hidden");
    for (const hidden of [bar.querySelector("[data-header-places]"), bar.querySelector("[data-header-account]")]) expect(hidden).toHaveClass("hidden", "lg:flex");
    // The pair hangs 8px into the 16px margin, as drawn.
    expect(bar).toHaveClass("pr-2");
  });

  it("stays put (not sticky) on phones in a conversation, so the keyboard leaves room for the messages", () => {
    pathname = "/messages/c1";
    const { container } = renderNav(fakeAuthValue());
    const header = container.querySelector("header");
    expect(header).toHaveClass("relative", "lg:sticky");
    expect(header).not.toHaveClass("sticky");
    cleanup();
    pathname = "/messages/blocked";
    const other = renderNav(fakeAuthValue());
    expect(other.container.querySelector("header")).toHaveClass("sticky");
  });

  it("scrolls away at every width on the door check-in page, so it doesn't sit lit above the scanner", () => {
    pathname = "/dashboard/evt-1/check-in";
    const { container } = renderNav(fakeAuthValue());
    const header = container.querySelector("header");
    expect(header).toHaveClass("relative");
    expect(header).not.toHaveClass("sticky");
    expect(header).not.toHaveClass("lg:sticky");
    cleanup();
    pathname = "/dashboard/evt-1";
    expect(renderNav(fakeAuthValue()).container.querySelector("header")).toHaveClass("sticky");
  });

  it("names its two navigation landmarks distinctly: the desktop row's Primary, the phone menu's Site menu (A11)", () => {
    const { menu } = renderNav(fakeAuthValue({ status: "signed-out" }));
    const primary = screen.getAllByRole("navigation", { name: "Primary", hidden: true });
    expect(primary).toHaveLength(1);
    expect(primary[0].closest("#site-menu")).toBeNull();
    expect(within(menu).getByRole("navigation", { name: "Site menu", hidden: true })).toBeInTheDocument();
  });
});
