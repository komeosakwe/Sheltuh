"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { adminGetShareCounts } from "@/lib/api/admin";
import type { AdminShareCounts as Report, EventShareCounts, ShareMethodCount } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDateShortYear } from "@/lib/format";
import { SHARE_METHOD_LABELS } from "@/lib/share-methods";
import { AdminEmpty, AdminSectionHead, AdminStat, AdminStats, adminCardClass, adminTagClass, T } from "./admin-ui";
import { actionErrorText } from "./OrganiserItem";

type Load = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; report: Report };

const STATUS_WORDS: Record<EventShareCounts["status"], string> = {
  draft: "Draft",
  pending_review: "In review",
  published: "Published",
  rejected: "Not published",
};

const count = (n: number) => n.toLocaleString("en-AU");

/** A Melbourne calendar day ("2026-11-30") as "30 Nov 2026". */
const dayFormat = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
export const formatDay = (day: string) => dayFormat.format(new Date(`${day}T00:00:00Z`));

/**
 * /admin/shares (docs/architecture.md, "Share counts"): how often events are shared, and how. Every event together
 * (three figures, then each method), then the most shared events, each with the methods it was shared by, over the
 * last 30 days and all time. Counts only: nobody who shared is recorded, so there's nobody to show.
 */
export default function AdminShareCounts() {
  const { getAccessToken: getToken } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [load, setLoad] = useState<{ attempt: number; state: Load } | null>(null);

  useEffect(() => {
    let cancelled = false;
    adminGetShareCounts(getToken).then(
      (report) => {
        if (!cancelled) setLoad({ attempt, state: { status: "ready", report } });
      },
      (err: unknown) => {
        if (!cancelled) setLoad({ attempt, state: { status: "error", message: actionErrorText(err, "Couldn’t load share counts. Try again.") } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, getToken]);

  const state: Load = load?.attempt === attempt ? load.state : { status: "loading" };
  if (state.status === "loading") return <LoadingState text="Loading share counts…" />;
  if (state.status === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="danger" role="alert">
          {state.message}
        </Notice>
        <Button variant="outline" size="sm" className="min-h-11" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }

  const { report } = state;
  if (!report.available) {
    return <AdminEmpty title="Not counting yet">Shares are counted once the database update for share counts is applied.</AdminEmpty>;
  }
  const recent = `Since ${formatDay(report.recentFrom)}`;
  const more = report.eventCount > report.events.length;

  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <AdminStats label="Shares">
        <AdminStat value={count(report.totals.last30Days)} label="Shares in the last 30 days" helper={recent} />
        <AdminStat
          value={count(report.totals.allTime)}
          label="Shares all time"
          helper={report.countedSince ? `Counted since ${formatDay(report.countedSince)}` : "None yet"}
        />
        <AdminStat value={count(report.eventCount)} label="Events shared" helper="At least once, all time" />
      </AdminStats>

      <section aria-labelledby="shares-by-method" className="flex flex-col gap-4">
        <AdminSectionHead id="shares-by-method" title="By method" note="Every event" />
        <MethodTable labelledBy="shares-by-method" rows={report.totals.byMethod} />
      </section>

      <section aria-labelledby="shares-by-event" className="flex flex-col gap-4">
        <AdminSectionHead id="shares-by-event" title="By event" count={report.events.length} more={more} note="Most shared first" />
        {report.events.length === 0 ? (
          <AdminEmpty title="No shares yet">Each share of an event shows here, with how it was shared.</AdminEmpty>
        ) : (
          <ol className="flex flex-col gap-4">
            {report.events.map((event) => (
              <EventRow key={event.eventId} event={event} />
            ))}
          </ol>
        )}
        {more && (
          <p className={`${T.bodyS} text-muted`}>
            The {count(report.events.length)} most shared of {count(report.eventCount)} events shared.
          </p>
        )}
      </section>
    </div>
  );
}

function EventRow({ event }: { event: EventShareCounts }) {
  const headingId = `shares-event-${event.eventId}`;
  const used = event.byMethod.filter((m) => m.allTime > 0);
  return (
    <li className={`${adminCardClass} flex flex-col gap-4 p-4 md:p-6`}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 id={headingId} className={`break-words ${T.h4}`}>
            <Link href={`/admin/events/${encodeURIComponent(event.eventId)}/analytics`} className="underline-offset-2 hover:underline">
              {event.title}
            </Link>
          </h3>
          <p className={`${T.monoS} text-muted`}>{formatDateShortYear(event.startsAt, event.timeZone)}</p>
        </div>
        {event.status !== "published" && <span className={adminTagClass}>{STATUS_WORDS[event.status]}</span>}
      </div>
      <p className={T.bodySStrong}>
        {count(event.last30Days)} in the last 30 days · {count(event.allTime)} all time
      </p>
      <MethodTable labelledBy={headingId} rows={used} />
    </li>
  );
}

/** Method, last 30 days, all time: one row a method. */
function MethodTable({ labelledBy, rows }: { labelledBy: string; rows: ShareMethodCount[] }) {
  return (
    <table aria-labelledby={labelledBy} className="w-full table-fixed border-collapse text-left">
      <thead>
        <tr className="border-b border-foreground">
          <th scope="col" className={`py-3 pr-2 ${T.tag} text-muted`}>
            Method
          </th>
          <th scope="col" className={`w-24 py-3 pr-2 text-right md:w-36 ${T.tag} text-muted`}>
            Last 30 days
          </th>
          <th scope="col" className={`w-20 py-3 text-right md:w-36 ${T.tag} text-muted`}>
            All time
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.method} className="border-b border-surface-border">
            <th scope="row" className={`py-3 pr-2 break-words ${T.bodySStrong}`}>
              {SHARE_METHOD_LABELS[row.method]}
            </th>
            <td className={`py-3 pr-2 text-right tabular-nums ${T.monoM}`}>{count(row.last30Days)}</td>
            <td className={`py-3 text-right tabular-nums ${T.monoM}`}>{count(row.allTime)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
