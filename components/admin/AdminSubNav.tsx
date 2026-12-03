"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { navLinkClass } from "@/components/AuthNavLinks";
import { buttonClass } from "@/components/ui/Button";
import CountBadge from "@/components/ui/CountBadge";
import { AREA_COUNT_WORD, areaCount, type AdminArea } from "@/lib/admin-summary";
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

const NEW_EVENT_HREF = "/admin/events/new";
/** Messages to ticket holders: a page of its own, reached from Emails, so Emails is its section. */
export const EVENT_MESSAGES_HREF = "/admin/event-messages";
/** Tickets sent on ("Send ticket to a friend"): reached from Emails' "Find an order" and the hub, so Emails is its section. */
export const TICKET_TRANSFERS_HREF = "/admin/ticket-transfers";
/** An organiser email sent by hand: under Emails (its path is inside /admin/emails, so Emails is its section). */
export const SEND_EMAIL_HREF = "/admin/emails/send";

/** The link for this page: the hub only on /admin itself; a section for its own pages too (an event's edit page is Events). */
export function adminSectionFor(pathname: string): string | null {
  if (pathname === "/admin") return "/admin";
  if (pathname === NEW_EVENT_HREF) return NEW_EVENT_HREF;
  if (pathname === EVENT_MESSAGES_HREF || pathname === TICKET_TRANSFERS_HREF) return "/admin/emails";
  const match = ADMIN_SUB_NAV.find((link) => link.href !== "/admin" && (pathname === link.href || pathname.startsWith(`${link.href}/`)));
  return match?.href ?? null;
}

/**
 * The admin sub-nav, on every admin page (app/admin/layout.tsx): each area
 * with what's waiting there as a badge, and New event as a button at the
 * end. The badge number is decorative; the link's name carries the count
 * ("Events, 3 waiting"). The current area has aria-current (the umlaut and
 * an underline, as in the main nav): "page" on the area's own page, "true"
 * on a page inside it (an event's edit page is in Events; the breadcrumbs
 * mark that page itself). Wraps on phones: no sideways scrolling, every link
 * is 44px tall, and the links' own padding is the only gap between them
 * until sm, so the rows stay few at 320px.
 */
export default function AdminSubNav() {
  const pathname = usePathname();
  const summary = useAdminSummary()?.summary ?? null;
  const section = adminSectionFor(pathname);

  return (
    <nav aria-label="Admin" className="border-b border-foreground">
      <ul className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-0 gap-y-0 px-3 py-1 sm:gap-x-2 sm:gap-y-1 sm:px-6 sm:py-2">
        {ADMIN_SUB_NAV.map((link) => {
          const count = summary && link.area ? areaCount(summary, link.area) : 0;
          return (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={section === link.href ? (pathname === link.href ? "page" : "true") : undefined}
                className={`${navLinkClass} inline-flex min-h-11 items-center`}
              >
                {link.label}
                {link.area && (
                  <CountBadge
                    count={count}
                    srText={`, ${count} ${AREA_COUNT_WORD[link.area]}`}
                    dataAttribute="data-admin-count"
                  />
                )}
              </Link>
            </li>
          );
        })}
        <li className="sm:ml-auto">
          <Link
            href={NEW_EVENT_HREF}
            aria-current={section === NEW_EVENT_HREF ? "page" : undefined}
            className={buttonClass("outline", "sm", "min-h-11")}
          >
            New event
          </Link>
        </li>
      </ul>
    </nav>
  );
}
