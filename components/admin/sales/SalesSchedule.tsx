"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { addDays } from "@/lib/sales";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import { useTyped, type OnTyped } from "./SalesDiscard";
import SalesField, { fieldProps } from "./SalesField";
import { DayChoices } from "./sales-parts";

const SHORT = new Intl.DateTimeFormat("en-AU", { weekday: "short", timeZone: "UTC" });
const LONG = new Intl.DateTimeFormat("en-AU", { weekday: "long", timeZone: "UTC" });
const at = (day: string) => new Date(`${day}T00:00:00Z`);

/** The next `count` weekdays after `today` (YYYY-MM-DD each). */
export function nextWeekdays(today: string, count: number): string[] {
  const days: string[] = [];
  for (let day = addDays(today, 1); days.length < count; day = addDays(day, 1)) {
    if (at(day).getUTCDay() % 6 !== 0) days.push(day);
  }
  return days;
}

/**
 * The day to write to someone, with the next three weekdays to choose in one
 * press (docs/design/sales-crm.md §7.2). Nothing is sent: on that day they're
 * in Today with the email ready.
 */
export default function SalesSchedule({
  today,
  day: scheduled,
  busy,
  hint,
  onTyped,
  onSave,
  onCancel,
}: {
  today: string;
  /** The day it's scheduled for already, when it is. */
  day: string | null;
  busy: boolean;
  /** What happens then, under the field. */
  hint: string;
  onTyped: OnTyped;
  onSave: (day: string) => void;
  onCancel: () => void;
}) {
  const [day, setDay] = useState(scheduled ?? "");
  const [error, setError] = useState<string>();
  const dayRef = useRef<HTMLInputElement>(null);
  useEffect(() => dayRef.current?.focus(), []);
  useTyped("reminder", day !== (scheduled ?? ""), onTyped);
  const tomorrow = addDays(today, 1);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!(day >= tomorrow)) {
      setError("Choose a day after today.");
      dayRef.current?.focus();
      return;
    }
    setError(undefined);
    onSave(day);
  }

  const props = fieldProps("sales-schedule", error);
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <SalesField id="sales-schedule" label="Schedule for" error={error}>
        <input
          {...props}
          aria-describedby={[props["aria-describedby"], "sales-schedule-hint"].filter(Boolean).join(" ")}
          ref={dayRef}
          type="date"
          min={tomorrow}
          max={addDays(today, 3650)}
          value={day}
          onChange={(event) => setDay(event.target.value)}
          className={adminInputClass}
        />
      </SalesField>
      <DayChoices
        choices={nextWeekdays(today, 3).map((weekday) => ({ label: SHORT.format(at(weekday)), spoken: LONG.format(at(weekday)), day: weekday }))}
        value={day}
        onChoose={(choice) => {
          setDay(choice);
          setError(undefined);
        }}
      />
      <p id="sales-schedule-hint" className={`${T.bodyS} text-muted`}>
        {hint}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("outline")}>
          {busy ? "Saving…" : "Schedule email"}
        </button>
        <button type="button" className={adminTextButtonClass} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
