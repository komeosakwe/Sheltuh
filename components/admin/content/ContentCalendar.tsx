"use client";

import { addMonths, itemsByDay, monthDays, STAGE_LABELS, timeText, weekDays, weekStart, type ContentItem } from "@/lib/content-board";
import { addDays } from "@/lib/sales";
import { AdminChip, AdminChips, adminTextButtonClass, T } from "../admin-ui";
import { kindLine } from "./content-parts";

export type CalendarMode = "month" | "week";

const MONTH = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", month: "long", year: "numeric" });
const DAY_LONG = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
const DAY_SHORT = new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "short" });
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/**
 * The Calendar: scheduled and posted items by their Melbourne day, a month or
 * a week at a time. A grid from 768px; below, the days that have something,
 * one under another. `on` is a day in the month or week shown.
 */
export default function ContentCalendar({
  items,
  mode,
  on,
  today,
  onMode,
  onGo,
  onOpen,
  onAdd,
}: {
  items: readonly ContentItem[];
  mode: CalendarMode;
  on: string;
  today: string;
  onMode: (mode: CalendarMode) => void;
  onGo: (day: string) => void;
  onOpen: (item: ContentItem) => void;
  onAdd: (day: string) => void;
}) {
  const byDay = itemsByDay(items);
  const month = on.slice(0, 7);
  const days = mode === "month" ? monthDays(month) : weekDays(weekStart(on));
  const title = mode === "month" ? MONTH.format(utc(`${month}-01`)) : `${DAY_SHORT.format(utc(days[0]))} to ${DAY_SHORT.format(utc(days[6]))}`;
  const step = (by: 1 | -1) => (mode === "month" ? `${addMonths(month, by)}-01` : addDays(on, 7 * by));
  const shown = days.filter((day) => mode === "week" || day.startsWith(month));
  const count = shown.reduce((n, day) => n + (byDay.get(day)?.length ?? 0), 0);

  return (
    <div className="flex flex-col gap-4" data-content-calendar={mode}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button type="button" aria-label={mode === "month" ? "Previous month" : "Previous week"} onClick={() => onGo(step(-1))} className={adminTextButtonClass}>
            <span aria-hidden="true">←</span>
          </button>
          <h2 className={T.h4} aria-live="polite">
            {title}
            <span className="sr-only">{`, ${count} ${count === 1 ? "item" : "items"}`}</span>
          </h2>
          <button type="button" aria-label={mode === "month" ? "Next month" : "Next week"} onClick={() => onGo(step(1))} className={adminTextButtonClass}>
            <span aria-hidden="true">→</span>
          </button>
          <button type="button" onClick={() => onGo(today)} className={adminTextButtonClass}>
            Today
          </button>
        </div>
        <AdminChips label="Show">
          <AdminChip pressed={mode === "month"} onClick={() => onMode("month")}>
            Month
          </AdminChip>
          <AdminChip pressed={mode === "week"} onClick={() => onMode("week")}>
            Week
          </AdminChip>
        </AdminChips>
      </div>

      {/* From 768px: the grid. */}
      <div className="hidden md:block">
        <div aria-hidden="true" className="grid grid-cols-7 gap-px border-b border-foreground pb-2">
          {WEEKDAYS.map((day) => (
            <span key={day} className={`${T.monoS} text-muted`}>
              {day}
            </span>
          ))}
        </div>
        <ol className="grid grid-cols-7 border-l border-surface-border">
          {days.map((day) => {
            const list = byDay.get(day) ?? [];
            const outside = mode === "month" && !day.startsWith(month);
            return (
              <li
                key={day}
                data-content-day={day}
                className={`flex flex-col gap-1 border-r border-b border-surface-border p-2 ${mode === "week" ? "min-h-60" : "min-h-28"} ${outside ? "text-muted" : ""}`}
              >
                <span className="flex items-center justify-between">
                  <span className={`${T.monoS} ${day === today ? "rounded-full bg-foreground px-2 text-background" : ""}`}>
                    <span className="sr-only">{DAY_LONG.format(utc(day))}</span>
                    <span aria-hidden="true">{Number(day.slice(8))}</span>
                  </span>
                  <button type="button" onClick={() => onAdd(day)} aria-label={`Add an item on ${DAY_LONG.format(utc(day))}`} className={`${T.monoS} min-h-8 rounded-control px-2 text-muted hover:bg-hover hover:text-foreground`}>
                    +
                  </button>
                </span>
                {list.map((item) => (
                  <Entry key={item.id} item={item} onOpen={onOpen} compact={mode === "month"} />
                ))}
              </li>
            );
          })}
        </ol>
      </div>

      {/* Below 768px: the days with something on them. */}
      <div className="md:hidden">
        {count === 0 ? (
          <p className={`${T.bodyS} text-muted`}>{mode === "month" ? "Nothing scheduled this month." : "Nothing scheduled this week."}</p>
        ) : (
          <ol className="flex flex-col">
            {shown
              .filter((day) => byDay.has(day))
              .map((day) => (
                <li key={day} className="flex flex-col gap-2 border-b border-surface-border py-3">
                  <h3 className={`${T.bodySStrong} ${day === today ? "underline decoration-2 underline-offset-4" : ""}`}>{DAY_LONG.format(utc(day))}</h3>
                  {byDay.get(day)!.map((item) => (
                    <Entry key={item.id} item={item} onOpen={onOpen} compact={false} />
                  ))}
                </li>
              ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function Entry({ item, onOpen, compact }: { item: ContentItem; onOpen: (item: ContentItem) => void; compact: boolean }) {
  const posted = item.stage === "posted";
  return (
    <button
      type="button"
      data-content-entry={item.id}
      onClick={() => onOpen(item)}
      className={`flex min-h-11 flex-col items-start rounded-control border px-2 py-1 text-left hover:border-foreground lg-fine:min-h-8 ${posted ? "border-surface-border bg-hover" : "border-foreground bg-background"}`}
    >
      <span className={`${T.monoS}`}>
        {timeText(item.scheduledAt!)}
        {posted && ` · ${STAGE_LABELS.posted}`}
      </span>
      <span className={`${compact ? "line-clamp-2 text-xs leading-[1.3] font-medium" : T.bodySStrong} break-words`}>{item.title}</span>
      {!compact && <span className="text-xs leading-[1.3] text-muted">{kindLine(item)}</span>}
    </button>
  );
}
