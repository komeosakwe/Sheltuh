"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import SignOutFailed from "@/components/auth/SignOutFailed";
import CountBadge from "@/components/ui/CountBadge";
import { useSignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import AccountAvatar from "./AccountAvatar";
import { MY_TICKETS_HREF, type NavAccount } from "./useNavAccount";

export const ACCOUNT_MENU_ID = "account-menu";

/**
 * A row (navigation-search.md §5.2 and §5.16, the "Avatar menu" board): 44px, and 40px as drawn from 1024px with a
 * fine pointer (brand-supplement.md §1.4), 16px
 * semibold, the label 16px in from the panel's padding; --menu-hover (cream in Light, #2e2b26 in
 * Dark) under the pointer, on keyboard focus and while pressed.
 */
const rowClass =
  "group flex min-h-11 w-full items-center justify-between gap-3 rounded-control px-4 text-left text-base leading-6 font-semibold hover:bg-menu-hover focus-visible:bg-menu-hover active:bg-menu-hover lg-fine:min-h-10";

/** The menu's two hairlines, edge to edge across the panel as drawn (through its 8px padding). */
const dividerClass = "-mx-2 h-px bg-surface-border";

/** Whether a popover is showing; false where the selector isn't supported (jsdom, old browsers). */
function isPopoverOpen(element: HTMLElement): boolean {
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

/**
 * Saved's count, as the board draws it: the number in a 24 × 16 pill in the other of the panel's
 * two fills (cream on white, white on a hovered row; Dark: #2e2b26, flush with a hovered row).
 * The number is decorative; `srText` puts it in the link's name. Never a live region.
 */
function MenuCount({ count, srText }: { count: number | null; srText: string }) {
  if (!count) return null;
  return (
    <>
      <span
        aria-hidden="true"
        data-menu-count=""
        className="inline-flex h-4 min-w-6 items-center justify-center rounded-full bg-menu-hover px-2 text-xs leading-4 font-semibold text-foreground tabular-nums group-hover:bg-menu group-focus-visible:bg-menu dark:group-hover:bg-menu-hover dark:group-focus-visible:bg-menu-hover"
      >
        {count > 99 ? "99+" : count}
      </span>
      <span className="sr-only">{srText}</span>
    </>
  );
}

/**
 * The header's avatar and its menu (navigation-search.md §5.2 and §5.16; the "Avatar menu" board),
 * from `lg`. The avatar (the member's photo in a 40px circle, Latte's 1201 frames) is a disclosure button: it
 * toggles a native `popover="auto"` panel holding `nav "Account"`: who's signed in, then Profile,
 * My tickets, Saved (its count), Messages (the unread badge), Your events (organisers), Admin
 * (admins), Settings and Log out.
 *
 * Keyboard: Tab from the avatar walks into the panel (it follows the button in the DOM), Arrow
 * Up / Down, Home and End move between its rows too, Escape closes it and puts focus back on
 * the avatar, and tabbing out of it closes it. An outside click closes it (light dismiss).
 *
 * The panel (280px, radius 16, as drawn) sits 8px under the 64px header, its right edge on the
 * avatar's (the row's right padding: 32px, 64px from 1280px): all CSS, so it's right before hydration too. It sits in the black header's DOM
 * (an ink section), so `data-surface="page"` puts it back on the page's theme: white with a 1px
 * hairline in Light (no shadow, as drawn), #1c1b17 with a 1px white stroke in Dark.
 */
export default function AccountMenu({ account }: { account: NavAccount }) {
  const {
    auth,
    current,
    unreadCount,
    adminWaiting,
    savedCount,
    profile,
    profileHref,
    profileCurrent,
    ticketsCurrent,
    name,
    showEvents,
    avatarCurrent,
  } = account;
  const router = useRouter();
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // Signs out everywhere, then the menu closes and it's home. If that fails they're still signed in: the menu stays
  // open, with why under Log out (focus stays on it, to try again), until it closes.
  const signOut = useSignOutEverywhere(auth, () => {
    close();
    router.push("/");
  });
  const dismissSignOutError = signOut.dismiss;

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    function handleToggle(event: ToggleEvent) {
      setOpen(event.newState === "open");
      if (event.newState === "closed") dismissSignOutError();
    }
    // Tabbing out of the panel (anywhere but back to the avatar) closes it.
    function handleFocusOut(event: FocusEvent) {
      const next = event.relatedTarget;
      if (!(next instanceof Node)) return;
      if (panel?.contains(next) || buttonRef.current?.contains(next)) return;
      panel?.hidePopover?.();
    }
    panel.addEventListener("toggle", handleToggle);
    panel.addEventListener("focusout", handleFocusOut);
    // Opened before hydration (the button is a native popoverTarget): sync to it.
    if (isPopoverOpen(panel)) setOpen(true);
    return () => {
      panel.removeEventListener("toggle", handleToggle);
      panel.removeEventListener("focusout", handleFocusOut);
    };
  }, [dismissSignOutError]);

  function close() {
    panelRef.current?.hidePopover?.();
  }

  function items(): HTMLElement[] {
    return Array.from(panelRef.current?.querySelectorAll<HTMLElement>("a[href], button") ?? []);
  }

  // Escape is handled here as well as by the browser, so focus always lands back on the avatar.
  function handlePanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      buttonRef.current?.focus();
      return;
    }
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const target =
      event.key === "ArrowDown"
        ? list[(index + 1) % list.length]
        : event.key === "ArrowUp"
          ? list[(index - 1 + list.length) % list.length]
          : event.key === "Home"
            ? list[0]
            : event.key === "End"
              ? list[list.length - 1]
              : undefined;
    if (!target) return;
    event.preventDefault();
    target.focus();
  }

  // Arrow Down on the avatar opens the menu (if it's closed) and moves into it.
  function handleButtonKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "ArrowDown") return;
    event.preventDefault();
    const panel = panelRef.current;
    if (panel && !isPopoverOpen(panel)) panel.showPopover?.();
    items()[0]?.focus();
  }


  // A link closes the menu (a link to the page already showing doesn't navigate).
  function row(href: string, label: string, extra?: ReactNode, isCurrent?: "page" | "location") {
    return (
      <li>
        <Link href={href} aria-current={isCurrent} className={rowClass} onClick={close}>
          {/* The current page (Latte, Dec 2026): the dots left of the label, at the row's 16px padding and centred on
              its line, the label 40px in past them, as the phone drawer's places (globals.css umlaut-side; no
              underline). Only the current row has them, so no row's dots ever sit over its word. */}
          {isCurrent ? (
            <span className="umlaut umlaut-side min-w-0 pl-10" data-current="">
              {label}
            </span>
          ) : (
            <span className="min-w-0">{label}</span>
          )}
          {extra}
        </Link>
      </li>
    );
  }

  const line2 = profile?.displayName ? auth.email : undefined;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        popoverTarget={ACCOUNT_MENU_ID}
        aria-controls={ACCOUNT_MENU_ID}
        aria-expanded={open}
        aria-label="Account"
        data-header-avatar=""
        data-current={avatarCurrent ? "" : undefined}
        onKeyDown={handleButtonKeyDown}
        className="umlaut nav-avatar rounded-full"
      >
        {/* The member's photo in the 40px circle, as Latte's 1201 frames draw it (no initial, no caret): it loads once
            the header row is on screen, without opening the menu; the cream circle while it loads or with none. */}
        <AccountAvatar account={account} size="nav" />
      </button>
      {/* No display class on the root: it would override the closed popover's display:none. */}
      <div
        id={ACCOUNT_MENU_ID}
        ref={panelRef}
        popover="auto"
        data-surface="page"
        data-account-menu=""
        onKeyDown={handlePanelKeyDown}
        className="popover-fade top-18 right-8 bottom-auto left-auto m-0 max-h-[calc(100dvh-5rem)] w-70 overflow-y-auto rounded-card border border-surface-border bg-menu p-2 text-foreground dark:border-foreground xl:right-16"
      >
        <nav aria-label="Account">
          {/* Who's signed in: not a link (Profile is the first row). */}
          <div className="flex items-center gap-4 px-2 py-4">
            <AccountAvatar account={account} size="nav" />
            <span className="flex min-w-0 flex-col">
              <span className="truncate body-m font-semibold">{profile === undefined ? auth.email : name}</span>
              {line2 && <span className="truncate meta text-muted">{line2}</span>}
            </span>
          </div>
          <div aria-hidden="true" className={`mb-2 ${dividerClass}`} />
          <ul className="flex flex-col">
            {row(profileHref, "Profile", undefined, profileCurrent)}
            {row(MY_TICKETS_HREF, "My tickets", undefined, ticketsCurrent)}
            {row("/saved", "Saved", <MenuCount count={savedCount} srText={`, ${savedCount} saved`} />, current("/saved"))}
            {row(
              "/messages",
              "Messages",
              <CountBadge count={unreadCount} srText={`, ${unreadCount} unread`} dataAttribute="data-unread-badge" tone="signal" shape="pill" />,
              current("/messages"),
            )}
            {showEvents && row("/dashboard", "Your events", undefined, current("/dashboard"))}
            {auth.isAdmin &&
              row(
                "/admin",
                "Admin",
                <CountBadge count={adminWaiting} srText={`, ${adminWaiting} waiting`} dataAttribute="data-admin-badge" shape="pill" />,
                current("/admin"),
              )}
            {row("/account", "Settings", undefined, current("/account"))}
          </ul>
          <div aria-hidden="true" className={`my-2 ${dividerClass}`} />
          {/* The board's Log out. Light: --signal-text (#d03e00), 4.8:1 on white and 4.59:1 on the cream
              hover row (owner, 19 Nov 2026: accessibility over the board's #ff4800 here). Dark: the board's
              --signal (#ff4800), 5.07:1 on the panel (navigation-search.md §5.16). */}
          <button
            type="button"
            onClick={signOut.signOut}
            aria-disabled={signOut.pending || undefined}
            className={`${rowClass} text-signal-text dark:text-signal`}
          >
            {signOut.pending ? "Logging out…" : "Log out"}
          </button>
          {signOut.error && (
            <SignOutFailed
              error={signOut.error}
              onThisDeviceOnly={() => void signOut.signOutThisDevice()}
              className="pt-2"
              errorClassName="mx-4"
              actionClassName={rowClass.replace(" lg-fine:min-h-10", "")}
            />
          )}
        </nav>
      </div>
    </>
  );
}
