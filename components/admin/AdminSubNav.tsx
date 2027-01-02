"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { AREA_COUNT_WORD, areaCount, type AdminArea } from "@/lib/admin-summary";
import { shownCount } from "@/lib/counts";
import { useAdminSummary } from "./AdminSummaryProvider";
import { CONTENT_HREF, isContentPath, isSalesRolePath, SALES_HREF, useSalesOnly } from "./sales-access";
import { contentBoardEnabled } from "@/lib/content-board-flag";

interface SubNavLink {
  href: string;
  label: string;
  /** Whose count the link carries ("Reports, 3 open"). */
  area?: AdminArea;
}

/** In the order of the hub's "Needs you" (most urgent first), then the tools. Fixed: never re-sorted by count. */
export const ADMIN_SUB_NAV: SubNavLink[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/reports", label: "Reports", area: "reports" },
  { href: "/admin/events", label: "Events", area: "events" },
  { href: "/admin/organisers", label: "Organisers", area: "organisers" },
  { href: "/admin/emails", label: "Emails", area: "emails" },
  { href: "/admin/payouts", label: "Payouts", area: "payouts" },
  { href: "/admin/trending", label: "Trending" },
  { href: "/admin/banners", label: "Banners" },
  { href: "/admin/invites", label: "Invites" },
  { href: SALES_HREF, label: "Sales" },
];

/** The content board's place: after Sales, only while NEXT_PUBLIC_CONTENT_BOARD is on. */
const CONTENT_LINK: SubNavLink = { href: CONTENT_HREF, label: "Content" };

/** Every place there is now: the fixed list, and Content while the board is on. */
export const adminPlaces = (): SubNavLink[] => (contentBoardEnabled() ? [...ADMIN_SUB_NAV, CONTENT_LINK] : ADMIN_SUB_NAV);

/** Creating an event for an organiser: Events' "New event" button and the Overview's "Create an event" lead here. */
export const NEW_EVENT_HREF = "/admin/events/new";
/** Messages to ticket holders: a page of its own, reached from Emails, so Emails is its section. */
export const EVENT_MESSAGES_HREF = "/admin/event-messages";
/** Tickets sent on ("Send ticket to a friend"): reached from Emails' "Find an order" and the hub, so Emails is its section. */
export const TICKET_TRANSFERS_HREF = "/admin/ticket-transfers";
/** An organiser email sent by hand: under Emails (its path is inside /admin/emails, so Emails is its section). */
export const SEND_EMAIL_HREF = "/admin/emails/send";

/**
 * The link for this page: the Overview only on /admin itself; a section for its own pages too (an
 * event's edit page, and New event, are in Events).
 */
export function adminSectionFor(pathname: string): string | null {
  if (pathname === "/admin") return "/admin";
  if (pathname === EVENT_MESSAGES_HREF || pathname === TICKET_TRANSFERS_HREF) return "/admin/emails";
  if (isContentPath(pathname)) return CONTENT_HREF;
  const match = ADMIN_SUB_NAV.find((link) => link.href !== "/admin" && (pathname === link.href || pathname.startsWith(`${link.href}/`)));
  return match?.href ?? null;
}

/**
 * The admin console's places, on every admin page (AdminFrame), drawn two ways from one list (only one is ever
 * shown, so there's only ever one "Admin" nav on screen):
 *
 * - `variant="sidebar"`, in the side panel from 768px ("Admin / Sidebar · 1201", 807:16237, and its drawer below
 *   1024px): each place a 48px row, 16px in, radius 8, 8px apart, in Label/Button (Medium 16/1.3), white; the current
 *   one filled orange with a black label (the component's note). What's waiting sits at the row's right in an orange
 *   pill, radius 8, 8px in, with a black Mono/S number. Text only, no icons (the frames' note on 807:31403).
 * - `variant="tabs"`, below 768px, the 390 frame's tab strip (807:10950, "Admin tabs"): a 52px row under the header
 *   on the page colour over a 1px border/subtle rule, the places 24px apart in Body/S Strong, the current one in the
 *   text colour over a 2px underline, the rest text/secondary. It scrolls sideways inside itself (the page never
 *   does), and the current place is scrolled into view.
 *
 * The badge number is decorative; the link's name carries the count ("Events, 3 waiting"). The
 * current place has aria-current: "page" on the area's own page, "true" on a page inside it.
 */
export default function AdminSubNav({
  variant = "sidebar",
  onNavigate,
}: {
  variant?: "sidebar" | "tabs";
  /** Called when a place is chosen (the drawer closes). */
  onNavigate?: () => void;
}) {
  const tabs = variant === "tabs";
  const pathname = usePathname();
  const summary = useAdminSummary()?.summary ?? null;
  // The sales role has the sales tracker, and the content board while it's on.
  const all = adminPlaces();
  const places = useSalesOnly() ? all.filter(({ href }) => isSalesRolePath(href)) : all;
  const section = adminSectionFor(pathname);
  const listRef = useRef<HTMLUListElement>(null);

  // The tab strip: bring the current place into view (only the strip scrolls, never the page). Again when
  // the strip or a place in it changes size (it can mount hidden, before the admin check, with nothing to
  // measure yet, and the counts come in later).
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    function reveal() {
      const current = list?.querySelector<HTMLElement>("[aria-current]");
      if (!list || !current || list.scrollWidth <= list.clientWidth) return;
      // Where it sits in the strip's scrolled content (the strip is its offset parent: it's positioned, so its
      // screen-reader-only text stays clipped inside it rather than widening the page).
      const left = current.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft;
      if (left < list.scrollLeft || left + current.offsetWidth > list.scrollLeft + list.clientWidth) {
        // Centred in the strip, with its neighbours either side (as the phone mockups show it).
        list.scrollLeft = Math.max(0, left - (list.clientWidth - current.offsetWidth) / 2);
      }
    }
    reveal();
    if (typeof ResizeObserver === "undefined") return;
    // The strip, and each place in it: their counts arrive after the first paint and widen them.
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    for (const item of list.children) observer.observe(item);
    return () => observer.disconnect();
  }, [pathname]);

  return (
    <nav
      aria-label="Admin"
      data-admin-nav={variant}
      className={tabs ? "border-b border-surface-border bg-background md:hidden" : "w-full"}
    >
      <ul
        ref={tabs ? listRef : undefined}
        className={tabs ? "relative flex gap-6 overflow-x-auto px-4 [scrollbar-width:none]" : "flex flex-col gap-2"}
      >
        {places.map(({ href, label, area }) => {
          const count = summary && area ? areaCount(summary, area) : 0;
          const current = section === href ? (pathname === href ? "page" : "true") : undefined;
          return (
            <li key={href} className="shrink-0">
              <Link
                href={href}
                aria-current={current}
                onClick={onNavigate}
                className={`flex items-center whitespace-nowrap motion-safe:transition-colors ${
                  tabs
                    ? `h-13 gap-2 border-b-2 ${current ? "border-foreground text-foreground" : "border-transparent text-muted hover:text-foreground"}`
                    : `h-12 gap-4 rounded-control px-4 focus-visible:outline-paper ${
                        current ? "bg-signal text-ink" : "text-paper hover:bg-paper/10 focus-visible:bg-paper/10"
                      }`
                }`}
              >
                <span className={`leading-[1.3] font-medium tracking-[-0.0075em] ${tabs ? "text-sm" : "flex-1 text-base"}`}>
                  {label}
                  {count > 0 && area && <span className="sr-only">{`, ${count} ${AREA_COUNT_WORD[area]}`}</span>}
                </span>
                {count > 0 && (
                  <span
                    aria-hidden="true"
                    data-admin-count=""
                    className="inline-flex shrink-0 items-center rounded-badge bg-signal px-2 font-mono text-xs leading-[1.3] text-ink tabular-nums"
                  >
                    {shownCount(count)}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
