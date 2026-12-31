"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import {
  HeaderAccount,
  MenuAccount,
  MenuOrganisersButton,
  headerNavClass,
} from "@/components/AuthNavLinks";
import UMark from "@/components/brand/UMark";
import Wordmark from "@/components/brand/Wordmark";
import HomeLogoLink from "@/components/HomeLogoLink";
import { useNavAccount } from "@/components/nav/useNavAccount";
import SearchBar from "@/components/SearchBar";
import { CITY_PAGE_PATHS } from "@/lib/city-paths";
import { LISTING_PAGE_PATHS } from "@/lib/listing-pages";
import { useSuggestedEvents } from "@/lib/suggested-events";

const MENU_ID = "site-menu";

/**
 * The phone bar's logo: the orange SHELTÜH wordmark of the "Header / Mobile" and "Menu drawer /
 * Mobile" boards (navigation-search.md §5.3), which are newer than the Mobile (390) spec's Ü mark.
 * Pending Latte's confirmation (§9.2 Q2): "umark" puts the Ü back.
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

/** The places' words are centred in their 40px item, on the row's middle with the buttons and the avatar (1201 frames). */
const PLACE_CLASS = `${headerNavClass} py-2`;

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
        // "Icon/Menu" of "Header / Mobile" (66:6962): three square-ended 20 × 2 bars, 6 apart.
        <path d="M2 6h20M2 12h20M2 18h20" strokeLinecap="butt" />
      )}
    </svg>
  );
}

/**
 * Site header, as Latte's FINAL 1201 frames draw it: "Site header" (fan pages: 769:12481 signed in, 769:12783 signed
 * out), the admin's "Header" (807:10904) and "Header / Mobile" (769:12534). One 64px black row at every width
 * (--header-h: the 1203 dev notes' height; the 1201 instances' extra height is their hidden dots and underline
 * layers), black in both themes: an ink section, like the footer (the owner's call, 22 Nov 2026), so everything in
 * it is white on black: the wordmark (the phone bar's stays orange), the places, the outlined buttons and the avatar.
 * The phone drawer is ink too. The avatar menu, a popover in the bar's DOM, is put back on the page's theme
 * (data-surface="page"). From lg a 1px rule along its foot, drawn inside it: #a3a09a (ink's --muted) on the fan
 * pages, white in the admin (807:10904); below lg only in Dark (#333); none on the home, where the 1203 frames draw
 * header, gaps and page as one area.
 *
 * From `lg` (1024px): the white wordmark (89px wide); then the Primary navigation landmark: Discover, Nearby and
 * Community (Label/Nav, 18 Medium; the two 6px orange squares over the current one and on hover), a spacer, and
 * the account area (components/AuthNavLinks.tsx: Sign in and For organisers, or the signed-in member's: Admin for
 * admins, For organisers, Messages and the avatar), whose avatar opens the avatar menu. 64px in from 1280px, 32px
 * at 1024px; 32px between every item. The frames draw only 1440: at 1024–1279px the words are 16px, the buttons
 * 40px with 16px sides and the gaps 24px (the 1203 frames' row there), so an admin's row fits. Before the account area
 * the search icon (the owner's call, Dec 2026, over the 1201 frames, which draw no search): it grows into the 1203
 * frames' search bar (components/SearchBar.tsx `inHeader`), laid over the row so nothing in it moves. Not on Nearby
 * and /search, which have their own.
 *
 * Below `lg` (phones and tablets): the orange wordmark (19px tall), the search icon (the header's SearchBar, which
 * opens the full-screen search sheet; not on /search and Nearby, which have their own, nor while the drawer is
 * open) and Menu, 40 × 48px targets. Menu opens a black drawer under the bar, a native popover (Escape and outside
 * taps close it, focus returns to Menu; while it's open the page behind is inert and Tab cycles through the bar and
 * the drawer): the three places in Label/Menu (40px bold) with the orange dots left of the current one, then the
 * account (navigation-search.md §5.3). The theme switch is in the footer only.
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
  // The admin's header draws its foot rule in white (807:10904); the fan pages' in ink's --muted, #a3a09a (769:12481).
  const inAdmin = pathname === "/admin" || pathname.startsWith("/admin/");

  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);
  // The page itself, or (Discover) the section: /events, the Australia pages (/art, /free), the city pages
  // (/melbourne/art) and every event's page belong to Discover.
  const current = (href: string): "page" | "true" | undefined =>
    isActive(href)
      ? "page"
      : href === "/" && (pathname.startsWith("/events") || LISTING_PAGE_PATHS.includes(pathname) || CITY_PAGE_PATHS.includes(pathname))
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
    // The 1px rule along its foot, drawn inside the header (after:) so it stays exactly --header-h tall. From lg
    // (the 1201 desktop frames): ink's --muted (grey-400 #a3a09a), white in the admin. The phone bar (769:12534) draws
    // none, so below lg it's only where black meets black (Dark), in ink's --surface-border (grey-700 #353330). Never on
    // the home.
    <header
      data-surface="ink"
      // Holds still while a page is pushed in under it (app/globals.css, "card to event page").
      data-site-header=""
      onKeyDown={handleHeaderKeyDown}
      className={`group/header ${atDoor ? "relative" : inThread ? "relative lg:sticky" : "sticky"} top-0 z-30 pt-[env(safe-area-inset-top)] after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:hidden after:h-px after:bg-surface-border ${onHome ? "" : `dark:after:block lg:after:block ${inAdmin ? "lg:after:bg-foreground" : "lg:after:bg-muted"}`}`}
    >
      {/* The one row at every width: 16px in on phones, 32px from 768px and at 1024px, 64px from 1280px (the
          page's margin), full width on any screen (owner, 13 Nov), not stopping at the page column. */}
      <div
        ref={compactBarRef}
        data-header-row=""
        className="flex h-16 items-center pl-4 pr-2 md:pl-8 md:pr-6 lg:gap-6 lg:px-8 xl:gap-8 xl:px-16"
      >
        {/* Below lg the orange wordmark, 19px tall (the "Header / Mobile" and "Menu drawer / Mobile" boards); from lg
            the white one, 89px wide (the 1201 frames' 89 × 26 logo box). The link carries the name. */}
        {COMPACT_LOGO === "wordmark" ? (
          // min-w-0 / max-w-full: with 200% text at 320px it shrinks to fit beside Search and Menu.
          <HomeLogoLink className="-ml-2 flex h-12 min-w-0 shrink items-center rounded-control px-2 lg:ml-0 lg:shrink-0 lg:px-0" onActivate={closeMenu}>
            <Wordmark className="h-4.75 w-auto max-w-full -translate-y-0.5 text-signal lg:h-auto lg:w-[5.5625rem] lg:translate-y-0 lg:text-foreground" />
          </HomeLogoLink>
        ) : (
          <HomeLogoLink className="-ml-2 flex size-12 shrink-0 items-center justify-center rounded-control" onActivate={closeMenu}>
            <UMark className="h-8 w-auto lg:hidden" />
            <Wordmark className="hidden h-auto w-[5.5625rem] lg:block" />
          </HomeLogoLink>
        )}
        {/* The row's navigation landmark: the places, the spacer (holding the phone bar's search icon) and the
            account area, in visual order. */}
        <nav aria-label="Primary" className="flex min-w-0 flex-1 items-center lg:gap-6 xl:gap-8">
          <div data-header-places="" className="hidden shrink-0 items-center gap-6 lg:flex xl:gap-8">
            {PRIMARY_LINKS.map((link) => (
              <Link key={link.href} href={link.href} className={PLACE_CLASS} aria-current={current(link.href)}>
                {link.label}
              </Link>
            ))}
          </div>
          {/* The spacer, with the search icon at its right edge: below lg it opens the search sheet; from lg it grows
              into the 1203 frames' bar, laid over the row (centred here when 560px fit, else over the places). */}
          <div data-header-search-slot="" className="flex min-w-0 flex-1 justify-end">
            {showSearch && <SearchBar inHeader suggestedEvents={suggestedEvents} />}
          </div>
          <div data-header-account="" className="hidden shrink-0 items-center gap-6 lg:flex xl:gap-8">
            <HeaderAccount account={account} />
          </div>
        </nav>
        {/* No count on Menu or Close: the "Header / Mobile" and "Menu drawer / Mobile" boards draw none. */}
        <button
          ref={menuButtonRef}
          type="button"
          popoverTarget={MENU_ID}
          className="flex h-12 w-11 shrink-0 items-center justify-center rounded-control lg:hidden"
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
          <MenuOrganisersButton account={account} />
          <MenuAccount account={account} />
        </nav>
      </div>
    </header>
  );
}
