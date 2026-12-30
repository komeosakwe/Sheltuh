"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { countText, hoursText, needsYouTotal } from "@/lib/admin-summary";
import { adminListEvents, adminListOrganisers } from "@/lib/api/admin";
import type { AdminEventRecord, AdminSummary } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatEventDateShort, formatTimeAgo } from "@/lib/format";
import { ArrowRightIcon } from "./admin-icons";
import { T } from "./admin-ui";
import { AdminPageHeader } from "./AdminPage";
import { NEW_EVENT_HREF, TWO_STEP_HREF } from "./AdminSubNav";
import { useAdminSummary } from "./AdminSummaryProvider";
import { DOOR_EVENTS_HREF, RECENTLY_PUBLISHED_HREF } from "./event-queue-filters";

/**
 * The Overview's cards ("Admin / Needs you tile" and "Admin / Manage card", 807:10886 and 807:10890):
 * the page colour, a 1px border/subtle edge, radius 16, 24px in, their parts 8px apart, cream under
 * the pointer. Each card is one link.
 */
const cardClass = `flex flex-col gap-2 rounded-card border border-surface-border bg-background p-6 text-foreground motion-safe:transition-colors hover:bg-hover`;

/** "3 h", "under a minute": how long since, without "ago" (formatTimeAgo). */
function waited(iso: string, now: number): string {
  const ago = formatTimeAgo(iso, now);
  return ago === "just now" ? "under a minute" : ago.replace(/ ago$/, "");
}

/** The latest time an event was sent in for review, from its log (else its last change). */
function lastSubmittedAt(event: AdminEventRecord): string {
  return event.moderationLog
    .filter((entry) => entry.action === "submitted")
    .reduce((latest, entry) => (entry.at > latest ? entry.at : latest), "") || event.updatedAt;
}

/** What the tiles can say beyond the counts: who or what has waited longest, from the queues themselves. */
interface Oldest {
  /** The event submission that has waited longest (ISO), when the whole queue was read. */
  eventAt: string | null;
  /** The organiser application that has waited longest, when the whole queue was read. */
  organiser: { name: string; at: string } | null;
}

/**
 * Reads the two review queues (one page each) for the tiles' "Oldest waiting 3 h" and "Print Club ·
 * 4 h ago" lines, only while something is waiting there. A queue longer than a page says nothing (the
 * API sorts by start or by last change, so a part can't say which is oldest); a failure says nothing
 * either: the tile keeps its count and its Review link.
 */
function useOldest(summary: AdminSummary | null): Oldest {
  const auth = useAuth();
  const getToken = auth.getAccessToken;
  const events = summary?.eventsPending.count ?? 0;
  const organisers = summary?.organisersPending.count ?? 0;
  const organisersAt = summary?.organisersPending.oldestAt ?? null;
  const [oldest, setOldest] = useState<Oldest & { key: string }>({ key: "", eventAt: null, organiser: null });
  const key = `${events}|${organisers}|${organisersAt}`;

  useEffect(() => {
    if (!events && !organisers) return;
    let cancelled = false;
    Promise.all([
      events
        ? adminListEvents({ status: "pending_review", limit: 50 }, getToken).then(
            (page) =>
              page.nextCursor || page.items.length === 0
                ? null
                : page.items.map(lastSubmittedAt).reduce((a, b) => (b < a ? b : a)),
            () => null,
          )
        : Promise.resolve(null),
      organisers
        ? adminListOrganisers({ status: "pending", limit: 50 }, getToken).then(
            (page) => {
              if (page.nextCursor || page.items.length === 0) return null;
              const first = page.items.reduce((a, b) => (b.updatedAt < a.updatedAt ? b : a));
              return { name: first.displayName, at: first.updatedAt };
            },
            () => null,
          )
        : Promise.resolve(null),
    ]).then(([eventAt, organiser]) => {
      if (!cancelled) setOldest({ key, eventAt, organiser });
    });
    return () => {
      cancelled = true;
    };
  }, [key, events, organisers, getToken]);

  return oldest.key === key ? oldest : { eventAt: null, organiser: null };
}

interface Tile {
  href: string;
  label: string;
  count: number | null;
  /** The line under the label: "All clear", or what's waiting and "Review →". */
  helper: string;
}

/** The four "Needs you" tiles, in a fixed order (most urgent first), whatever the counts. */
function needsYouTiles(summary: AdminSummary | null, oldest: Oldest, now: number, unavailable = false): Tile[] {
  const reports = summary?.reportsOpen;
  const events = summary?.eventsPending;
  const organisers = summary?.organisersPending;
  const failed = summary?.emailsFailed.count ?? null;
  // No counts: still coming, or they couldn't be had (the alert above says why).
  const loading = unavailable ? "Couldn’t check" : "Checking…";
  return [
    {
      href: "/admin/reports",
      label: "Member reports",
      count: reports?.count ?? null,
      helper: !reports
        ? loading
        : reports.count
          ? `${reports.oldestAt ? `Oldest waiting ${waited(reports.oldestAt, now)} · ` : ""}Review →`
          : "All clear",
    },
    {
      href: "/admin/events",
      label: "Event submissions",
      count: events?.count ?? null,
      helper: !events
        ? loading
        : events.count
          ? `${oldest.eventAt ? `Oldest waiting ${waited(oldest.eventAt, now)} · ` : ""}Review →`
          : "All clear",
    },
    {
      href: "/admin/organisers",
      label: "Organiser applications",
      count: organisers?.count ?? null,
      helper: !organisers
        ? loading
        : organisers.count
          ? oldest.organiser
            ? `${oldest.organiser.name} · ${formatTimeAgo(oldest.organiser.at, now)} · Review →`
            : `${organisers.oldestAt ? `Oldest waiting ${waited(organisers.oldestAt, now)} · ` : ""}Review →`
          : "All clear",
    },
    {
      href: "/admin/emails",
      label: "Failed ticket emails",
      count: failed,
      helper: failed === null ? loading : failed ? "Waiting for a resend · Review →" : "All clear",
    },
  ];
}

interface ManageCard {
  href: string;
  title: string;
  /** What's there now ("3 in the last 3 days"); null for a card that counts nothing, or while it loads. */
  status: string | null;
  description: string;
}

/** The Manage cards, in the frame's order (807:10903), then Two-step sign-in (added since; not in the frame). */
function manageCards(summary: AdminSummary | null): ManageCard[] {
  const published = summary?.eventsPublishedByOrganisers;
  const transfers = summary?.transfersOpen;
  const door = summary?.doorEvents;
  return [
    {
      href: "/admin/events?status=published",
      title: "Find an event",
      status: null,
      description: "Edit, unpublish, change a seat map or curate Trending.",
    },
    {
      href: RECENTLY_PUBLISHED_HREF,
      title: "Recently published",
      status: published
        ? `${published.count ? published.count.toLocaleString("en-AU") : "None"} in the last ${hoursText(published.windowHours)}`
        : null,
      description: "Unpublish anything that shouldn’t be live.",
    },
    {
      href: "/admin/organisers?status=approved",
      title: "Find an organiser",
      status: null,
      description: "Suspend, or remove a logo or video.",
    },
    {
      href: NEW_EVENT_HREF,
      title: "Create an event",
      status: null,
      description: "For an approved organiser, or a Sheltüh-run one.",
    },
    {
      href: "/admin/invites",
      title: "Invite someone",
      status: null,
      description: "As an organiser or a member.",
    },
    {
      href: "/admin/payouts",
      title: "Payouts",
      status: transfers ? (transfers.count ? countText(transfers.count, "to check", "to check") : "All clear") : null,
      description: "Retry, release or cancel organiser transfers.",
    },
    {
      href: "/admin/trending",
      title: "Trending",
      status: null,
      description: "Boost an event or keep it out.",
    },
    {
      href: "/admin/campaign-links",
      title: "Campaign links",
      status: null,
      description: "A tracked link or QR code for a post, bio or poster.",
    },
    {
      href: "/admin/sales",
      title: "Sales",
      status: null,
      description: "Who to contact next: hosts, venues, sponsors and funding.",
    },
    {
      href: DOOR_EVENTS_HREF,
      title: "Door check-in",
      status: door
        ? door.count
          ? `${countText(door.count, "event", "events")} in the next ${hoursText(door.windowHours)}`
          : `None in the next ${hoursText(door.windowHours)}`
        : null,
      description: "Sheltüh-run events only. Organisers run their own doors.",
    },
    {
      href: TWO_STEP_HREF,
      title: "Two-step sign-in",
      status: null,
      description: "A code from your phone when you sign in to admin.",
    },
  ];
}

/** A Needs you tile: the count (Heading/H1, orange when something's waiting, text/disabled at 0), the queue and what's waiting. */
function NeedsTile({ tile }: { tile: Tile }) {
  const id = `needs-${tile.href.replace(/\W+/g, "-")}`;
  return (
    <li className="w-36 shrink-0 snap-start md:w-auto">
      {/* Named by the queue and its count ("Member reports: 3"), described by the line under it. */}
      <Link href={tile.href} aria-labelledby={`${id}-label`} aria-describedby={`${id}-helper`} className={`${cardClass} h-full md:h-auto`}>
        <span
          aria-hidden="true"
          data-needs-count=""
          className={`text-[2.5rem] leading-[1.2] font-bold tracking-[-0.06em] tabular-nums ${tile.count ? "text-signal" : "text-disabled"}`}
        >
          {tile.count ?? "–"}
        </span>
        <span id={`${id}-label`} className={`${T.bodySStrong} text-foreground`}>
          {tile.label}
          <span className="sr-only">{tile.count != null ? `: ${tile.count}` : ""}</span>
        </span>
        <span id={`${id}-helper`} className={`${T.bodyS} text-muted`}>
          {tile.helper}
        </span>
      </Link>
    </li>
  );
}

/** A Manage card: the tool (Heading/H4) and its arrow, what's there now (Body/S Strong) and what it's for (Body/S). */
function Manage({ card }: { card: ManageCard }) {
  const id = `manage-${card.title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <li>
      {/* Named by the tool and what's there now, described by what it's for. */}
      <Link
        href={card.href}
        aria-labelledby={card.status ? `${id}-title ${id}-status` : `${id}-title`}
        aria-describedby={`${id}-description`}
        className={cardClass}
      >
        <span className="flex items-center justify-between gap-4">
          <span id={`${id}-title`} className={T.h4}>
            {card.title}
          </span>
          <ArrowRightIcon className="size-5" />
        </span>
        {card.status && (
          <span id={`${id}-status`} className={`${T.bodySStrong} text-foreground`}>
            {card.status}
          </span>
        )}
        <span id={`${id}-description`} className={`${T.bodyS} text-muted`}>
          {card.description}
        </span>
      </Link>
    </li>
  );
}

/** One of the Overview's sections ("Section title"): Heading/H3 16px over a 1px border/strong rule, then what's in it 24px below. */
function HubSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-6">
      <h2 id={id} className={`border-b border-foreground pb-4 ${T.h3}`}>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Jobs with no screen here, and where they're done instead. */
const OUTSIDE: { title: string; where: string }[] = [
  { title: "Refunds and disputes", where: "Handled in Stripe. Buyers ask from their order; we approve or decline there." },
  { title: "Who’s Going suspensions and switches", where: "Handled in the Who’s Going tools, not here." },
  { title: "Making someone an admin", where: "Done in the database by the Sheltüh team — ask Dhruv." },
  {
    title: "Moving a seat, or removing personal details from logs",
    where: "Done by the team in Supabase on request. Log what you changed and why.",
  },
];

/** The line under the title: today, then how much needs an admin ("Wed 25 Nov · 3 things need you"). */
function todayLine(summary: AdminSummary | null, now: number): string {
  const today = formatEventDateShort(new Date(now).toISOString());
  if (!summary) return today;
  const total = needsYouTotal(summary);
  return `${today} · ${total ? `${countText(total, "thing needs", "things need")} you` : "Nothing needs you"}`;
}

/**
 * /admin, the Overview (Latte's 807:10903 and, on phones, 807:10950): the title block with today's
 * date and how much needs an admin, then what needs an admin now (four tiles, their counts large;
 * a sideways row on phones), the tools, and what's done elsewhere, 48px apart (32 on phones). The
 * cards keep a fixed order (most urgent first) whatever the counts, so they're always where the
 * admin last found them. Without counts (still loading, or the summary failed) every link still works.
 */
export default function AdminHub() {
  const context = useAdminSummary();
  const summary = context?.summary ?? null;
  const failed = context?.failed ?? false;
  const denied = context?.denied ?? false;
  const oldest = useOldest(summary);
  const [now] = useState(() => Date.now());

  return (
    <div className="flex flex-col gap-8 md:gap-12">
      <AdminPageHeader
        above={<p className={`${T.monoS} text-muted`}>Sheltüh · Admin</p>}
        title="Admin"
        intro={<p className={`${T.monoM} text-muted`}>{todayLine(summary, now)}</p>}
      />

      <HubSection id="hub-needs-you" title="Needs you">
        {denied && (
          <Notice tone="danger" role="alert">
            Sheltüh says this account no longer has admin access, so what’s waiting can’t be shown. Sign out and in
            again; if it still says so, ask another admin.
          </Notice>
        )}
        {failed && (
          <div className="flex flex-col items-start gap-3">
            <Notice tone="danger" role="alert">
              Couldn’t check what’s waiting{summary ? ", so these counts may be out of date" : ""}. The links still work.
            </Notice>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => context?.refresh()}>
              Check again
            </Button>
          </div>
        )}
        {/* Phones: 144px tiles in a row that scrolls sideways inside itself (the 390 frame); from 768px, four across. */}
        <ul className="relative -mx-4 flex snap-x gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-4 md:items-start md:gap-6 md:overflow-visible md:px-0">
          {needsYouTiles(summary, oldest, now, failed || denied).map((tile) => (
            <NeedsTile key={tile.label} tile={tile} />
          ))}
        </ul>
      </HubSection>

      <HubSection id="hub-manage" title="Manage">
        <ul className="grid items-start gap-4 md:grid-cols-2 md:gap-6 xl:grid-cols-3">
          {manageCards(summary).map((card) => (
            <Manage key={card.title} card={card} />
          ))}
        </ul>
      </HubSection>

      <HubSection id="hub-outside" title="Done outside Sheltüh admin">
        <ul className="grid gap-6 md:grid-cols-2">
          {OUTSIDE.map((item) => (
            <li key={item.title} className="flex flex-col gap-2">
              <h3 className={`${T.bodySStrong} text-foreground`}>{item.title}</h3>
              <p className={`${T.bodyS} text-muted`}>{item.where}</p>
            </li>
          ))}
        </ul>
      </HubSection>
    </div>
  );
}
