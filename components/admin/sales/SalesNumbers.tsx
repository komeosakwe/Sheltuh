"use client";

import type { ReactNode } from "react";
import ProgressBar from "@/components/dashboard/ui/ProgressBar";
import { useIsPhone } from "@/components/ui/useIsPhone";
import { SALES_TRACKS, salesNumbers, shareOf, SOURCE_LABELS, TRACK_LABELS, type SalesCrm, type SalesTrack, type SalesTrackNumbers } from "@/lib/sales";
import { AdminChip, AdminChips, AdminEmpty, T } from "../admin-ui";
import { chipsClass } from "./sales-parts";
import { dollarsText } from "./sales-text";

const count = (n: number) => n.toLocaleString("en-AU");

/** How the whole team is going (docs/design/sales-crm.md §9). Plain figures: a percentage only when there are enough people for one. */
export default function SalesNumbers({ crm, today, track, onTrack }: { crm: Pick<SalesCrm, "people" | "targets" | "emails">; today: string; track: SalesTrack; onTrack: (track: SalesTrack) => void }) {
  const numbers = salesNumbers(crm, today);
  const { stages, sources } = numbers[track];
  const { week, replies } = crm.emails;

  if (crm.people.every(({ activity }) => !activity.contactedAt && !activity.latest)) {
    return <AdminEmpty title="No numbers yet">They’ll show up once you’ve contacted someone.</AdminEmpty>;
  }
  const against = ({ count: n, target }: { count: number; target: number }) => (target > 0 ? `${count(n)} of ${count(target)}` : count(n));
  const money = ({ cents, unknown }: { cents: number | null; unknown: number }) => (
    <>
      {dollarsText(cents ?? 0)}
      {unknown > 0 && <span className="block pt-1 font-sans text-xs text-muted">{`${count(unknown)} without a value`}</span>}
    </>
  );

  return (
    <div className="flex min-w-0 flex-col gap-10 max-md:gap-8">
      <section aria-labelledby="sales-against" className="flex flex-col gap-2">
        <h2 id="sales-against" className={T.h4}>
          Against targets
        </h2>
        <Figures
          labelledBy="sales-against"
          numbers={numbers}
          rows={[
            { label: "This week", value: ({ week: week_ }) => against(week_) },
            { label: "This month", value: ({ month }) => against(month) },
          ]}
        />
        <p className={T.bodyS}>{`${count(week)} ${week === 1 ? "email" : "emails"} and ${count(replies)} ${replies === 1 ? "reply" : "replies"} this week.`}</p>
        <p className={`${T.bodyS} text-muted`}>New people contacted. Weekly and monthly targets count weekdays.</p>
      </section>

      <section aria-labelledby="sales-value" className="flex flex-col gap-2">
        <h2 id="sales-value" className={T.h4}>
          Value
        </h2>
        <Figures
          labelledBy="sales-value"
          numbers={numbers}
          rows={[
            { label: "Still open", value: ({ open }) => money(open) },
            { label: "Won", value: ({ won }) => money(won) },
          ]}
        />
      </section>

      <div className="flex flex-col gap-6">
        <AdminChips label="Track" className={chipsClass}>
          {SALES_TRACKS.map((value) => (
            <AdminChip key={value} pressed={track === value} onClick={() => onTrack(value)}>
              {TRACK_LABELS[value]}
            </AdminChip>
          ))}
        </AdminChips>
        <div className="grid gap-8 lg:grid-cols-2 lg:gap-12">
          <section aria-labelledby="sales-stages" className="flex min-w-0 flex-col gap-2">
            <h2 id="sales-stages" className={T.h4}>
              Stage to stage
            </h2>
            {stages.every(({ count: on }) => on === 0) ? (
              <p className={`${T.bodyS} text-muted`}>Nobody has moved yet.</p>
            ) : (
              <dl className="border-t border-foreground">
                {stages.map(({ from, to, count: on, total }) => (
                  <Row key={from.key} label={`${from.label} to ${to.label}`} count={on} total={total} bar />
                ))}
              </dl>
            )}
          </section>
          <section aria-labelledby="sales-wins" className="flex min-w-0 flex-col gap-2">
            <h2 id="sales-wins" className={T.h4}>
              Where wins come from
            </h2>
            {sources.length === 0 ? (
              <p className={`${T.bodyS} text-muted`}>No wins yet.</p>
            ) : (
              <dl className="border-t border-foreground">
                {sources.map(({ source, count: won, total }) => (
                  <Row key={source} label={SOURCE_LABELS[source]} count={won} total={total} suffix=" won" />
                ))}
              </dl>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

/** "12 of 40 (30%)". The bar and the percentage wait for 20 people. */
function Row({ label, count: n, total, suffix = "", bar = false }: { label: string; count: number; total: number; suffix?: string; bar?: boolean }) {
  const share = shareOf(n, total);
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-surface-border py-3">
      <dt className={`min-w-0 break-words ${T.bodyS}`}>{label}</dt>
      <dd className={T.monoM}>{`${count(n)} of ${count(total)}${suffix}${share === null ? "" : ` (${share}%)`}`}</dd>
      {bar && share !== null && (
        <dd aria-hidden="true" className="basis-full pt-1">
          <ProgressBar value={n} max={total} track="bg-hover" />
        </dd>
      )}
    </div>
  );
}

interface FigureRow {
  label: string;
  value: (numbers: SalesTrackNumbers) => ReactNode;
}

/** The four tracks side by side; on a phone, turned around: a row a track. */
function Figures({ labelledBy, numbers, rows }: { labelledBy: string; numbers: Record<SalesTrack, SalesTrackNumbers>; rows: FigureRow[] }) {
  const phone = useIsPhone();
  const tracks = SALES_TRACKS.map((track) => ({ label: TRACK_LABELS[track], track }));
  const heads = phone ? rows.map(({ label }) => label) : tracks.map(({ label }) => label);
  const body = phone
    ? tracks.map(({ label, track }) => ({ label, cells: rows.map(({ value }) => value(numbers[track])) }))
    : rows.map(({ label, value }) => ({ label, cells: tracks.map(({ track }) => value(numbers[track])) }));
  return (
    <table aria-labelledby={labelledBy} className="w-full table-fixed border-collapse text-left">
      <thead>
        <tr className="border-b border-foreground">
          <td className={phone ? "w-20" : "w-40"} />
          {heads.map((label) => (
            <th key={label} scope="col" className={`py-3 pr-2 ${T.tag} text-muted`}>
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {body.map(({ label, cells }) => (
          <tr key={label} className="border-b border-surface-border align-top">
            <th scope="row" className={`py-3 pr-2 ${T.bodySStrong}`}>
              {label}
            </th>
            {cells.map((cell, index) => (
              <td key={heads[index]} className={`py-3 pr-2 break-words ${T.monoM}`}>
                {cell}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
