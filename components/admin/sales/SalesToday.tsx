"use client";

import { useState, type ReactNode } from "react";
import ProgressBar from "@/components/dashboard/ui/ProgressBar";
import { CheckIcon } from "@/components/dashboard/ui/icons";
import { Notice } from "@/components/ui/Section";
import {
  columnLabel,
  columnOf,
  eventCycle,
  newToday,
  personTitle,
  SALES_TRACKS,
  todayQueue,
  TRACK_LABELS,
  type SalesCrm,
  type SalesTargets,
  type SalesTodo,
} from "@/lib/sales";
import { adminButtonClass, adminCardClass, AdminEmpty, adminTextButtonClass, T } from "../admin-ui";
import { SalesMailAlerts, SalesMailFoot, SalesMailSheets, type MailSheet } from "./SalesMailBar";
import { EventTag, NeedsYou, StepWords, WhoseFilter, type WhoseProps } from "./sales-parts";
import { contactName, dueText, eventText, isLate, shortName, stepLine, TODAY_ORDER, whoseText } from "./sales-text";

/** People listed under Next, and how many more a press shows. */
const DUE_SHOWN = 8;
const NEW_SHOWN = 4;
const MORE = 20;

interface Props extends WhoseProps {
  crm: SalesCrm;
  today: string;
  /** The orange button: the step itself when it takes one press, or their record with it ready. */
  onStep: (todo: SalesTodo) => void;
  /** Opens their record with the step ready. */
  onReady: (todo: SalesTodo) => void;
  /** Opens their record as it is. */
  onOpen: (id: string) => void;
  /** Whose one-press step (closing, a suggested move) is being saved. */
  busy: string | null;
  /** Whose wasn't saved, and why: `elsewhere` for when they aren't next any more. */
  error: { id: string; error: string; elsewhere: string } | null;
  onAdd: () => void;
  onTargets: () => void;
  onRefresh: () => void;
  mailSheet: MailSheet | null;
  onMailSheet: (sheet: MailSheet) => void;
  onMailClose: () => void;
}

/** What to do now: the day's targets, then one queue across the tracks (docs/design/sales-crm.md §4). */
export default function SalesToday({ crm, today, onStep, onReady, onOpen, busy, error, onAdd, onTargets, onRefresh, mailSheet, onMailSheet, onMailClose, ...whoseProps }: Props) {
  const { whose, onWhose, me, names } = whoseProps;
  const { mail, targets } = crm;
  const counts = newToday(crm.people, today);
  const { due, fresh, next } = todayQueue(crm, today, whose);
  const [first, ...rest] = [...due, ...fresh];
  const isNew = first !== undefined && due.length === 0;
  const short = SALES_TRACKS.some((track) => counts[track] < targets[track]);
  const addPeople = (
    <button type="button" className={adminButtonClass("outline")} onClick={onAdd}>
      Add people
    </button>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <Targets counts={counts} targets={targets} onChange={onTargets} />

      <div className="flex flex-col gap-6 border-t border-surface-border pt-4 md:pt-6">
        {mail && <SalesMailAlerts mail={mail} onOpen={onMailSheet} />}

        {crm.people.length === 0 ? (
          <AdminEmpty title="Nobody here yet" action={addPeople}>
            Add the first person you want to contact.
          </AdminEmpty>
        ) : (
          <section aria-labelledby="sales-todo" className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h2 id="sales-todo" tabIndex={-1} className={`outline-offset-2 ${T.h4}`}>
                To do {due.length > 0 && <span className="ml-0.5 text-muted tabular-nums">{due.length}</span>}
              </h2>
              <WhoseFilter {...whoseProps} />
            </div>
            {rest.length > 0 && <p className={`-mt-2 ${T.bodyS} text-muted`}>{TODAY_ORDER}</p>}

            {error && error.id !== first?.person.id && (
              <Notice tone="danger" role="alert">
                {error.elsewhere}
              </Notice>
            )}

            {first ? (
              <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2 lg:gap-12">
                {/* A new person is a new card, so it fades in. */}
                <NextCard key={first.person.id} todo={first} today={today} busy={busy === first.person.id} error={error?.id === first.person.id ? error.error : null} onStep={onStep} onOpen={onOpen} />
                {rest.length > 0 && <After key={whose} due={isNew ? [] : due.slice(1)} fresh={isNew ? fresh.slice(1) : fresh} today={today} onReady={onReady} />}
              </div>
            ) : whose !== "all" ? (
              <div className="flex flex-col items-start gap-2">
                <p className={T.bodyM}>{whose === "none" ? "Nothing without an owner today." : `Nothing for ${whoseText(whose, me, names)} today.`}</p>
                <button type="button" className={`${adminTextButtonClass} -ml-1`} onClick={() => onWhose("all")}>
                  Show everyone
                </button>
              </div>
            ) : short ? (
              <AdminEmpty title="All caught up" action={addPeople}>
                Add more people to reach today’s target.
              </AdminEmpty>
            ) : (
              <AdminEmpty title="All done for today">{next && `Next is ${shortName(next.person)}, ${dueText(next.task.from, today)}.`}</AdminEmpty>
            )}
          </section>
        )}

        {mail && <SalesMailFoot mail={mail} today={today} onOpen={onMailSheet} />}
      </div>
      {mail && <SalesMailSheets mail={mail} open={mailSheet} onClose={onMailClose} onChanged={onRefresh} />}
    </div>
  );
}

/** People contacted for the first time today, against each track's target, side by side at every width that has room. */
function Targets({ counts, targets, onChange }: { counts: SalesTargets; targets: SalesTargets; onChange: () => void }) {
  return (
    <section aria-labelledby="sales-targets" className="@container flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id="sales-targets" className={T.h4}>
          First contacted today
        </h2>
        <button type="button" className={`${adminTextButtonClass} -mx-1 shrink-0 lg-fine:min-h-10`} onClick={onChange}>
          Change targets
        </button>
      </div>
      <dl className="grid grid-cols-2 gap-x-2 gap-y-4 @min-[18rem]:grid-cols-4 md:gap-x-6">
        {SALES_TRACKS.map((track) => {
          const [count, target] = [counts[track], targets[track]];
          return (
            <div key={track} className="flex min-w-0 flex-col gap-1">
              <dt className="text-xs leading-[1.3] font-medium tracking-[-0.0075em] md:text-sm">{TRACK_LABELS[track]}</dt>
              <dd className="flex flex-col gap-2">
                <span className="flex flex-wrap items-center gap-1 text-base leading-[1.2] font-bold tracking-[-0.0075em] tabular-nums md:text-2xl">
                  {target > 0 ? `${count} of ${target}` : count}
                  {target > 0 && count >= target && (
                    <>
                      <CheckIcon className="size-4" />
                      <span className="sr-only">target met</span>
                    </>
                  )}
                </span>
                {target > 0 && <ProgressBar value={count} max={target} track="bg-hover" />}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}

/** The one person to deal with now. Its orange button is the step. */
function NextCard({
  todo,
  today,
  busy,
  error,
  onStep,
  onOpen,
}: {
  todo: SalesTodo;
  today: string;
  busy: boolean;
  error: string | null;
  onStep: Props["onStep"];
  onOpen: Props["onOpen"];
}) {
  const { person, task } = todo;
  const title = personTitle(person);
  const cycle = eventCycle(person, today);
  const event = cycle.timing !== "later" && cycle.timing !== "none" ? eventText(cycle, today) : "";
  return (
    <div data-sales-next-card="" className={`${adminCardClass} fade-in flex min-w-0 flex-col !border-foreground p-4 md:p-6`}>
      <p className={`mb-2 ${T.monoS} text-muted`}>Next</p>
      <h3 className={`break-words ${T.h3}`}>{title}</h3>
      <p className={`mt-1 break-words ${T.bodyS} text-muted`}>
        {[contactName(person), TRACK_LABELS[person.track], columnLabel(person.track, columnOf(person))].filter(Boolean).join(" · ")}
      </p>
      {event && (
        <p className={`mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 ${T.bodyS}`}>
          <EventTag person={person} today={today} />
          <span className="min-w-0 break-words">{event}</span>
        </p>
      )}
      <div className={`mt-4 flex flex-col gap-1 ${T.bodyS}`}>
        <StepWords todo={todo} today={today} />
      </div>
      <button
        type="button"
        data-sales-next=""
        aria-label={`${task.what}: ${title}`}
        aria-disabled={busy || undefined}
        className={adminButtonClass("primary", "mt-4 w-full")}
        onClick={() => !busy && onStep(todo)}
      >
        {busy ? "Saving…" : task.what}
      </button>
      {error && (
        <div className="mt-4">
          <Notice tone="danger" role="alert">
            {error}
          </Notice>
        </div>
      )}
      <button type="button" className={`${adminTextButtonClass} mt-2 -mb-3 -ml-1 self-start lg-fine:-mb-2.5 lg-fine:min-h-10`} onClick={() => onOpen(person.id)}>
        Open their record
      </button>
    </div>
  );
}

/** Who comes after: what's due, then new people, with a count of their own so a long list doesn't make the day look impossible. */
function After({ due, fresh, today, onReady }: { due: SalesTodo[]; fresh: SalesTodo[]; today: string; onReady: Props["onReady"] }) {
  const [shown, setShown] = useState({ due: DUE_SHOWN, fresh: NEW_SHOWN });
  const group = (key: "due" | "fresh", heading: ReactNode, todos: SalesTodo[]) => {
    if (todos.length === 0) return null;
    const count = shown[key];
    return (
      <div className="flex flex-col">
        <h3 className={`font-normal ${T.monoS} text-muted`}>{heading}</h3>
        <ul>
          {todos.slice(0, count).map((todo) => (
            <Row key={todo.person.id} todo={todo} isNew={key === "fresh"} today={today} onReady={onReady} />
          ))}
        </ul>
        {todos.length > count && (
          <button
            type="button"
            className={`${adminTextButtonClass} mt-2 -ml-1 self-start lg-fine:min-h-10`}
            onClick={() => {
              const next = todos[count].person.id;
              setShown((current) => ({ ...current, [key]: count + MORE }));
              requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-sales-person="${CSS.escape(next)}"]`)?.focus());
            }}
          >
            {`Show ${Math.min(MORE, todos.length - count)} more`}
          </button>
        )}
      </div>
    );
  };
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {group("due", "After this", due)}
      {group("fresh", `Not contacted yet ${fresh.length.toLocaleString("en-AU")}`, fresh)}
    </div>
  );
}

function Row({ todo, isNew, today, onReady }: { todo: SalesTodo; isNew: boolean; today: string; onReady: Props["onReady"] }) {
  const { person, task } = todo;
  return (
    <li className="border-b border-surface-border last:border-b-0">
      <button type="button" data-sales-person={person.id} className="group flex min-h-14 w-full items-start justify-between gap-4 py-3 text-left" onClick={() => onReady(todo)}>
        <span className="flex min-w-0 flex-col gap-1">
          <span className={`line-clamp-2 break-words underline underline-offset-2 group-hover:decoration-2 ${T.bodySStrong}`}>{personTitle(person)}</span>{" "}
          <span className="line-clamp-2 text-xs leading-[1.3] break-words text-muted">{`${stepLine(task)} · ${TRACK_LABELS[person.track]}`}</span>{" "}
          <span className="empty:hidden">
            <EventTag person={person} today={today} />
          </span>
        </span>{" "}
        {!isNew && (
          <span className={`shrink-0 whitespace-nowrap ${T.monoS}`}>{isLate(task, today) ? <NeedsYou>{dueText(task.day, today)}</NeedsYou> : dueText(task.day, today)}</span>
        )}
      </button>
    </li>
  );
}
