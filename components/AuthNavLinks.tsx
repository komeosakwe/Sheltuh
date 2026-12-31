"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import AccountAvatar from "@/components/nav/AccountAvatar";
import AccountMenu from "@/components/nav/AccountMenu";
import { MY_TICKETS_HREF, type NavAccount } from "@/components/nav/useNavAccount";
import CountBadge from "@/components/ui/CountBadge";

/**
 * The sub-navs' link style (the dashboard's, the admin's, the seat page's tabs). `umlaut`
 * (app/globals.css) draws the brand's two dots over the label: orange on the current page
 * (aria-current) and under the pointer.
 */
export const navLinkClass =
  "umlaut relative px-2 py-2 text-[0.8125rem] leading-4 font-semibold uppercase tracking-[0.01em] text-foreground";

/**
 * A nav item in the site header (the "Nav item" of Latte's 1201 "Site header"): Label/Nav, Instrument Sans Medium
 * 18 in sentence case (`label-header`), 40px tall with the label centred, the header's two 6px orange squares (20px
 * across) centred over it on hover and on the current page, on the same row as the buttons' and the avatar's
 * (globals.css `umlaut-nav`; no underline). The places (components/Nav.tsx) and Sign in.
 */
export const headerNavClass = "umlaut umlaut-nav flex min-h-11 items-center label-header text-foreground lg-fine:min-h-10";

/** The header's outlined nav buttons ("Admin" and "For organisers", the 1201 "Nav button"): globals.css `nav-button`. */
const headerButtonClass = "umlaut nav-button";

/*
 * Prefetching (L8): the header is on every page and a Link prefetches its page as soon as it's on screen, so the
 * secondary links (For organisers, Admin, Messages; seldom followed from any one page, or dynamic pages whose prefetch
 * gives little) don't: a click loads the page as usual. The places, the logo and Sign in keep Next's default. The
 * drawer's and the avatar menu's links only show (and prefetch) once the person opens them, so they keep it too.
 * An approved organiser's dashboard is still prefetched on purpose (useNavAccount).
 */

/**
 * A row in the phone drawer's account list (navigation-search.md §5.3 and §5.16, the "Menu drawer
 * / Mobile" board): 64px to tap, a hairline above it, the 18px label 12px under the hairline.
 */
const menuRowClass = "block min-h-16 pt-3 label-nav";

const NOT_CONFIGURED = "Accounts aren't configured in this environment yet";

/**
 * The right of the desktop header (Latte's 1201 "Site header" 769:12783 and 769:12481, and the admin's "Header"
 * 807:10904), 32px apart. Signed out (and in the demo, where accounts aren't configured): Sign in, then the For
 * organisers nav button. Signed in: for admins the outlined Admin nav button first (no count: 807:10904 draws none;
 * what's waiting is on the admin's own pages), then the For organisers nav button, the outlined Messages button with
 * its unread count, and the round avatar (the member's photo), which opens the avatar menu
 * (components/nav/AccountMenu.tsx; never in the demo). For organisers, here and in the
 * drawer, goes straight to /dashboard for an approved organiser (NavAccount's organisersHref), and is then
 * never marked current (organisersCurrent: the avatar marks the dashboard).
 */
export function HeaderAccount({ account }: { account: NavAccount }) {
  const { auth, current, unreadCount, organisersHref, organisersCurrent } = account;
  const organisers = (
    <Link href={organisersHref} aria-current={organisersCurrent} className={headerButtonClass} prefetch={false}>
      For organisers
    </Link>
  );

  if (!auth.configured || auth.status !== "signed-in") {
    return (
      <>
        {auth.configured && auth.status === "loading" ? (
          <span className="label-header text-muted">…</span>
        ) : (
          <Link
            href="/login"
            aria-current={current("/login")}
            className={`${headerNavClass} py-2`}
            title={auth.configured ? undefined : NOT_CONFIGURED}
          >
            Sign in
          </Link>
        )}
        {organisers}
      </>
    );
  }

  return (
    <>
      {/* Admin: outlined like For organisers, before it (807:10904); its dots show on the admin's pages. No count, as
          the frame draws none (the owner's call): what's waiting is on the admin hub and sub-nav. */}
      {auth.isAdmin && (
        <Link href="/admin" aria-current={current("/admin")} data-outline-current="" className={headerButtonClass} prefetch={false}>
          Admin
        </Link>
      )}
      {/* The sales role: the sales tracker, the only admin page it opens (AdminShell). */}
      {auth.isSales && (
        <Link href="/admin/sales" aria-current={current("/admin/sales")} data-outline-current="" className={headerButtonClass} prefetch={false}>
          Sales
        </Link>
      )}
      {organisers}
      {/* Messages: outlined in grey (Latte's 1201 frames; white in the admin's, 807:10904), 42px like For organisers,
          the count in an orange pill. */}
      <Link
        href="/messages"
        aria-current={current("/messages")}
        data-admin-area={current("/admin") ? "" : undefined}
        className="umlaut nav-outline"
        prefetch={false}
      >
        Messages
        <UnreadBadge count={unreadCount} tone="signal" shape="pill" />
      </Link>
      <AccountMenu account={account} />
    </>
  );
}

/** The phone drawer's For organisers, right under Discover, Nearby and Community, in every state. */
export function MenuOrganisersButton({ account }: { account: NavAccount }) {
  return (
    <Link href={account.organisersHref} aria-current={account.organisersCurrent} className="btn btn-outline btn-lg mt-6 w-full">
      For organisers
    </Link>
  );
}

/**
 * The account part of the phone drawer (navigation-search.md §5.3 and §5.16, the "Menu drawer /
 * Mobile" board), at its foot. Signed out and in the demo: Sign in (orange) and For organisers
 * (outlined), 56px buttons 16px apart. Signed in: who's signed in (the round avatar, the 20px
 * name and "View profile", a link to the profile), then rows with hairlines: My tickets, Saved,
 * Messages (no counts: the board draws none), Your events (organisers) and Admin (admins; no
 * count either, as in the header). Settings and signing out are on /account. For organisers is
 * higher up, under the three places (MenuOrganisersButton; the owner moved it up from the foot, Dec 2026).
 */
export function MenuAccount({ account }: { account: NavAccount }) {
  const {
    auth,
    current,
    profile,
    profileHref,
    profileCurrent,
    ticketsCurrent,
    name,
    showEvents,
  } = account;

  if (!auth.configured || auth.status === "signed-out") {
    return (
      <div className="flex flex-col gap-4 pt-8">
        <Link
          href="/login"
          aria-current={current("/login")}
          className="btn btn-signal btn-lg w-full"
          title={auth.configured ? undefined : NOT_CONFIGURED}
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (auth.status === "loading") {
    return (
      <div className="flex flex-col gap-4 pt-8">
        <div className="flex min-h-16 items-center gap-4">
          <span aria-hidden="true" data-avatar-placeholder="" className="size-12 shrink-0 rounded-full bg-avatar-placeholder" />
          <span className="label-nav text-muted">…</span>
        </div>
      </div>
    );
  }

  function row(href: string, label: string, extra?: ReactNode, isCurrent: "page" | "location" | undefined = current(href)) {
    return (
      <li className="border-t border-surface-border">
        <Link href={href} aria-current={isCurrent} className={menuRowClass}>
          <span className="flex min-h-6 items-center justify-between gap-3">
            <span>{label}</span>
            {extra}
          </span>
        </Link>
      </li>
    );
  }

  const shownName = profile === undefined ? auth.email ?? "…" : name;
  return (
    <div className="flex flex-col pt-8">
      <Link
        href={profileHref}
        aria-label={`${shownName}, view profile`}
        aria-current={profileCurrent}
        className="flex min-h-16 items-center gap-4 pb-4"
      >
        <AccountAvatar account={account} size="card" />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-xl font-semibold">{shownName}</span>
          <span className="text-sm font-medium text-muted">View profile</span>
        </span>
      </Link>
      <ul className="flex flex-col">
        {row(MY_TICKETS_HREF, "My tickets", undefined, ticketsCurrent)}
        {row("/saved", "Saved")}
        {row("/messages", "Messages")}
        {showEvents && row("/dashboard", "Your events")}
        {auth.isAdmin && row("/admin", "Admin")}
        {auth.isSales && row("/admin/sales", "Sales")}
      </ul>
    </div>
  );
}

/**
 * The unread count beside "Messages". Not a live region: it changes in the
 * background every minute, and announcing that would be noise. The count is
 * part of the link's name instead ("Messages, 2 unread"), read when the link is.
 */
function UnreadBadge({ count, tone, shape }: { count: number | null; tone?: "plain" | "signal"; shape?: "badge" | "pill" }) {
  return <CountBadge count={count} srText={`, ${count} unread`} dataAttribute="data-unread-badge" tone={tone} shape={shape} />;
}
