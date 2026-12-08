"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  HeaderAccount,
  MenuAccount,
  headerNavClass,
} from "@/components/AuthNavLinks";
import UMark from "@/components/brand/UMark";
import Wordmark from "@/components/brand/Wordmark";
import HomeLogoLink from "@/components/HomeLogoLink";
import { useNavAccount } from "@/components/nav/useNavAccount";
import SearchBar from "@/components/SearchBar";
import { useSuggestedEvents } from "@/lib/suggested-events";

const MENU_ID = "site-menu";

/**
 * The phone bar's logo: the orange SHELTÜH wordmark of the "Header / Mobile" and "Menu drawer /
 * Mobile" boards (navigation-search.md §5.3), which are newer than the Mobile (390) spec's ü mark.
 * Pending Latte's confirmation (§9.2 Q2): "umark" puts the ü back.
 */
const COMPACT_LOGO: "wordmark" | "umark" = "wordmark";

/** Whether a popover is showing; false where the selector isn't supported (jsdom, old browsers). */
function isPopoverOpen(element: HTMLElement): boolean {
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

/**
 * Discover · Nearby · Community (the rules' Navigation board). Nearby is the map (/map keeps
 * its address); Community is its own page (/community, redesign PR 3).
 */
const PRIMARY_LINKS = [
  { href: "/", label: "Discover" },
  { href: "/map", label: "Nearby" },
  { href: "/community", label: "Community" },
] as const;

/**
 * Pages with a search bar of their own (/search, and Nearby's search and Where), where the header leaves its out:
 * one search, one location on the page.
 */
function hasOwnSearch(pathname: string): boolean {
  return pathname === "/search" || pathname === "/map" || pathname.startsWith("/map/");
}

/** The places' words sit 4px below the 40px item's centre, as the 1203 frames draw them (Sign in and Admin centre theirs). */
const PLACE_CLASS = `${headerNavClass} pt-3 pb-1`;

/**
 * While the phone menu is open the page behind it is inert: screen readers'
 * virtual cursor (which ignores focus) can't wander into content the panel
 * covers. The header stays live: it holds the menu and its Close button.
 */
function setPageInert(inert: boolean) {
  for (const el of document.querySelectorAll<HTMLElement>("main, footer")) {
    if (!el.closest("header")) el.toggleAttribute("inert", inert);
  }
}

function MenuIcon({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      className="size-6"
    >
      {open ? (
        <path d="M6 6l12 12M18 6 6 18" />
      ) : (
        <path d="M4 7h16M4 12h16M4 17h16" />
      )}
    </svg>
  );
}

/**
 * Site header, as the "Header · 64" and "Header / Mobile" rows of Latte's final 1203 homepage frames draw it
 * (953:7388 … 953:7600, dev notes 953:7882 and 953:7908): one 64px black row at every width (--header-h). The whole bar
 * is black in both themes: an ink section, like the footer (the owner's call, 22 Nov 2026), so everything in it is
 * white on black: the wordmark (the phone bar's stays orange), the places, For organisers' outline, the Messages chip
 * and the avatar. The phone drawer is ink too. The avatar menu, a popover in the bar's DOM, is put back on the page's
 * theme (data-surface="page"), so it looks as it did. In Dark, where the black bar meets the black page, a 1px #333
 * rule (ink's --surface-border), except on the home, where the frames draw header, gaps and page as one black area.
 *
 * From `lg` (1024px): the white wordmark; then the Primary navigation landmark: Discover, Nearby and Community
 * (Label/Button 16 Medium, the two 4px orange squares over the current one); the search (its own search landmark),
 * centred in the room between them and the account area; then the account area (components/AuthNavLinks.tsx: Sign
 * in and For organisers, or the signed-in member's), whose avatar opens the avatar menu. 64px in from 1280px, 32px at 1024px; 32px between groups (24px at 1280–1439px, where the search
 * needs the room). The search (components/SearchBar.tsx `inHeader`) is the frames' "Header search": from 1280px a
 * compact white bar, at most 560px, 44px tall (Search events, Where and a 36px orange Search), pinned to Light in both
 * themes; at 1024–1279px a 40px white-outline search button; on the phone bar the bare icon. Below 1280px it opens the
 * full-screen search sheet. Not on /search and Nearby, which have their own (hasOwnSearch), nor while the drawer is
 * open (the board draws only the wordmark and Close).
 *
 * Below `lg` (phones and tablets): the orange wordmark (19px tall), the search icon and Menu, 40 × 48px targets. Menu
 * opens a black drawer under the bar, a native popover (Escape and outside taps close it, focus returns to Menu;
 * while it's open the page behind is inert and Tab cycles through the bar and the drawer): the three places in
 * Label/Menu (40px bold) with the orange dots left of the current one, then the account (navigation-search.md §5.3).
 * The theme switch is in the footer only.
 */
export default function Nav() {
  const pathname = usePathname();
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const compactBarRef = useRef<HTMLDivElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const account = useNavAccount();
  // The page's loaded events, for the search's suggestions (the home offers its own: HomeSearchSuggestions).
  const suggestedEvents = useSuggestedEvents();
  const inThread = /^\/messages\/(?!blocked$)[^/]+$/.test(pathname);
  // At the door the header scrolls away at every width, so it doesn't sit lit above the scanner.
  const atDoor = /^\/dashboard\/[^/]+\/check-in$/.test(pathname);

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);
  // The page itself, or (Discover) the section: What's on and every event's page belong to Discover.
  const current = (href: string): "page" | "true" | undefined =>
    isActive(href)
      ? "page"
      : href === "/" && pathname.startsWith("/events")
        ? "true"
        : undefined;

  // Keep the button label in step with the popover, and move focus into the
  // menu when it opens (the browser moves it back to the button on close).
  // Tabbing out of the menu closes it, so keyboard focus never lands on page
  // content hidden behind the panel.
  useEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    function handleToggle(event: ToggleEvent) {
      const open = event.newState === "open";
      setMenuOpen(open);
      setPageInert(open);
      if (open) menu?.querySelector<HTMLElement>("a[href]")?.focus();
    }
    // Focus may move anywhere in the bar (the logo and Close, which Tab cycles to from the drawer's
    // last control) without closing it; anywhere else closes it.
    function handleFocusOut(event: FocusEvent) {
      const next = event.relatedTarget;
      if (!(next instanceof Node)) return;
      if (menu?.contains(next) || menuButtonRef.current?.contains(next) || compactBarRef.current?.contains(next)) return;
      menu?.hidePopover?.();
    }
    menu.addEventListener("toggle", handleToggle);
    menu.addEventListener("focusout", handleFocusOut);
    // The button is a native popoverTarget, so a tap before hydration already
    // opened the menu, and its toggle event fired before this listener: sync to it.
    if (isPopoverOpen(menu)) {
      setMenuOpen(true);
      setPageInert(true);
    }
    return () => {
      menu.removeEventListener("toggle", handleToggle);
      menu.removeEventListener("focusout", handleFocusOut);
      setPageInert(false);
    };
  }, []);

  // A completed navigation always closes the menu. hidePopover() is a no-op
  // when it's already closed; the optional call covers DOMs without the API.
  // Only on a change: on mount it would close a menu tapped open before
  // hydration (slow phones), so the menu flashed open and shut.
  const lastPathname = useRef(pathname);
  useEffect(() => {
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    menuRef.current?.hidePopover?.();
  }, [pathname]);

  function closeMenu() {
    menuRef.current?.hidePopover?.();
  }

  // While the drawer is open, Tab and Shift+Tab cycle through the bar (logo, Close) and the
  // drawer, never past them (the page behind is inert anyway). Escape closes it with focus back
  // on Menu: the browser does that for a popover too, and this makes it the same everywhere.
  function handleHeaderKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!menuOpen) return;
    if (event.key === "Escape") {
      event.preventDefault();
      menuRef.current?.hidePopover?.();
      menuButtonRef.current?.focus();
      return;
    }
    if (event.key !== "Tab") return;
    const items = [compactBarRef.current, menuRef.current].flatMap((scope) =>
      scope ? Array.from(scope.querySelectorAll<HTMLElement>("a[href], button:not([disabled])")) : [],
    );
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  // Links and actions close the menu (a link to the page already showing doesn't navigate).
  // The page is live again at once (the toggle event that also does it comes a task later), so
  // focus can move into it straight away.
  function closeMenuOnAction(event: MouseEvent<HTMLElement>) {
    if (event.target instanceof Element && event.target.closest("a, button")) {
      menuRef.current?.hidePopover?.();
      setPageInert(false);
    }
  }

  const onHome = pathname === "/";
  const showSearch = !hasOwnSearch(pathname) && !menuOpen;

  return (
    // In a conversation on phones the header scrolls away, leaving the screen
    // (and what the keyboard leaves of it) to the messages and the composer.
    // The top padding keeps it below a status bar or notch (viewport-fit=cover);
    // it's 0 on desktop and in iOS's black status-bar style.
    // Where black meets black (Dark), a 1px #333 rule (ink's --surface-border), drawn inside the
    // header (after:) so it stays exactly --header-h tall. In Light the black bar needs none, nor does the home.
    <header
      data-surface="ink"
      onKeyDown={handleHeaderKeyDown}
      className={`group/header ${atDoor ? "relative" : inThread ? "relative lg:sticky" : "sticky"} top-0 z-30 pt-[env(safe-area-inset-top)] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:hidden after:h-px after:bg-surface-border ${onHome ? "" : "dark:after:block"}`}
    >
      {/* The one row at every width: 16px in on phones, 32px from 768px and at 1024px, 64px from 1280px (the
          page's margin), full width on any screen (owner, 13 Nov), not stopping at the page column. */}
      <div
        ref={compactBarRef}
        data-header-row=""
        className="flex h-16 items-center pl-4 pr-2 md:pl-8 md:pr-6 lg:gap-8 lg:px-8 xl:gap-6 xl:px-16 min-[90rem]:gap-8"
      >
        {/* Below lg the orange wordmark, 19px tall (the "Header / Mobile" and "Menu drawer / Mobile" boards); from lg
            the white one, 22px tall (96px wide, as the frames). The link carries the name. */}
        {COMPACT_LOGO === "wordmark" ? (
          // min-w-0 / max-w-full: with 200% text at 320px it shrinks to fit beside Search and Menu.
          <HomeLogoLink className="-ml-2 flex h-12 min-w-0 shrink items-center rounded-control px-2 lg:mr-2 lg:ml-0 lg:shrink-0 lg:px-0 xl:mr-0 min-[90rem]:mr-2" onActivate={closeMenu}>
            <Wordmark className="h-4.75 w-auto max-w-full text-signal lg:h-5.5 lg:text-foreground" />
          </HomeLogoLink>
        ) : (
          <HomeLogoLink className="-ml-2 flex size-12 shrink-0 items-center justify-center rounded-control" onActivate={closeMenu}>
            <UMark className="h-8 w-auto lg:hidden" />
            <Wordmark className="hidden h-5.5 w-auto lg:block" />
          </HomeLogoLink>
        )}
        {/* The row's navigation landmark, as before the search joined it: the places, the search (its own search
            landmark) and the account area, in visual order. */}
        <nav aria-label="Primary" className="flex min-w-0 flex-1 items-center lg:gap-8 xl:gap-6 min-[90rem]:gap-8">
          <div data-header-places="" className="hidden shrink-0 items-center gap-8 lg:flex xl:gap-6 min-[90rem]:gap-8">
            {PRIMARY_LINKS.map((link) => (
              <Link key={link.href} href={link.href} className={PLACE_CLASS} aria-current={current(link.href)}>
                {link.label}
              </Link>
            ))}
          </div>
          {/* The search: centred in the room left from 1280px, at the right edge below it. */}
          <div data-header-search-slot="" className="flex min-w-0 flex-1 justify-end xl:justify-center">
            {showSearch && <SearchBar inHeader suggestedEvents={suggestedEvents} />}
          </div>
          <div data-header-account="" className="hidden shrink-0 items-center gap-6 lg:flex">
            <HeaderAccount account={account} />
          </div>
        </nav>
        {/* No count on Menu or Close: the "Header / Mobile" and "Menu drawer / Mobile" boards draw none. */}
        <button
          ref={menuButtonRef}
          type="button"
          popoverTarget={MENU_ID}
          className="flex h-12 w-10 shrink-0 items-center justify-center rounded-control lg:hidden"
        >
          <MenuIcon open={menuOpen} />
          <span className="sr-only">{menuOpen ? "Close" : "Menu"}</span>
        </button>
      </div>

      {/* Phone menu: a black drawer filling the screen under the bar, with no rule between them
          (ink in its own right: a popover, its own surface, though the header's ink would reach it).
          No display class on this root: it would override the popover's closed `display: none`
          and the menu could never close. It's fixed to the viewport, so it clears the top inset
          and a landscape notch itself (all 0 unless the device has them). */}
      <div
        id={MENU_ID}
        ref={menuRef}
        popover="auto"
        data-surface="ink"
        className="popover-fade inset-x-0 top-[calc(var(--header-h)+env(safe-area-inset-top))] bottom-auto m-0 h-[calc(100dvh-var(--header-h)-env(safe-area-inset-top))] w-full max-w-none overflow-y-auto overscroll-contain border-0 bg-background py-0 pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] text-foreground lg:hidden"
      >
        <nav
          // Its own name: the desktop row's nav is "Primary", and two landmarks shouldn't share one.
          aria-label="Site menu"
          onClick={closeMenuOnAction}
          className="page-container flex min-h-full flex-col pb-[calc(2rem+env(safe-area-inset-bottom))]"
        >
          {/* The three places on a 72px pitch, the first word's line 56px under the 64px bar (as the
              board), the words 40px in from the margin (56 from the screen's edge), the current
              one's dots in that gap. */}
          <ul className="flex flex-col pt-11">
            {PRIMARY_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  aria-current={current(link.href)}
                  className="label-menu umlaut umlaut-side block py-3 pl-10 break-words"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
          <MenuAccount account={account} />
        </nav>
      </div>
    </header>
  );
}
