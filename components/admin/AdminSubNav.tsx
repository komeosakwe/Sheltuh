"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { AREA_COUNT_WORD, areaCount, type AdminArea } from "@/lib/admin-summary";
import { shownCount } from "@/lib/counts";
import { useAdminSummary } from "./AdminSummaryProvider";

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
  { href: "/admin/invites", label: "Invites" },
];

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
  const match = ADMIN_SUB_NAV.find((link) => link.href !== "/admin" && (pathname === link.href || pathname.startsWith(`${link.href}/`)));
  return match?.href ?? null;
}

/**
 * The admin console's places, on every admin page (AdminFrame), drawn two ways from one list so
 * there's only ever one "Admin" nav:
 *
 * - From 1024px, in the sidebar ("Admin / Sidebar · 1201", 807:16237): each place a 48px row, 16px
 *   in, radius 8, 8px apart, in Label/Button (Medium 16/1.3), white; the current one filled orange
 *   with a black label (the component's note). What's waiting sits at the row's right in an orange
 *   pill, radius 8, 8px in, with a black Mono/S number. Text only, no icons (the frames' note on
 *   807:31403). `collapsed` (the « button): hidden from 1024px, the frame showing only its » button.
 * - Below it, the 390 frame's tab strip (807:10950, "Admin tabs"): a 52px row under the header on
 *   the page colour over a 1px border/subtle rule, the places 24px apart in Body/S Strong, the
 *   current one in the text colour over a 2px underline, the rest text/secondary. It scrolls sideways
 *   inside itself (the page never does), and the current place is scrolled into view.
 *
 * The badge number is decorative; the link's name carries the count ("Events, 3 waiting"). The
 * current place has aria-current: "page" on the area's own page, "true" on a page inside it.
 */
export default function AdminSubNav({ collapsed = false }: { collapsed?: boolean }) {
  const pathname = usePathname();
  const summary = useAdminSummary()?.summary ?? null;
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
      data-admin-nav=""
      className={`border-b border-surface-border bg-background lg:border-0 lg:bg-transparent ${collapsed ? "lg:hidden" : ""}`}
    >
      <ul ref={listRef} className="relative flex gap-6 overflow-x-auto px-4 [scrollbar-width:none] md:px-8 lg:flex-col lg:gap-2 lg:overflow-visible lg:px-0">
        {ADMIN_SUB_NAV.map(({ href, label, area }) => {
          const count = summary && area ? areaCount(summary, area) : 0;
          const current = section === href ? (pathname === href ? "page" : "true") : undefined;
          return (
            <li key={href} className="shrink-0">
              <Link
                href={href}
                aria-current={current}
                className={`flex h-13 items-center gap-2 border-b-2 whitespace-nowrap motion-safe:transition-colors lg:h-12 lg:gap-4 lg:rounded-control lg:border-b-0 lg:px-4 lg:focus-visible:outline-paper ${
                  current
                    ? "border-foreground text-foreground lg:bg-signal lg:text-ink"
                    : "border-transparent text-muted hover:text-foreground lg:text-paper lg:hover:bg-paper/10 lg:hover:text-paper lg:focus-visible:bg-paper/10"
                }`}
              >
                <span className="text-sm leading-[1.3] font-medium tracking-[-0.0075em] lg:flex-1 lg:text-base">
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
