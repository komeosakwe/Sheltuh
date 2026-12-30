import { CalendarIcon } from "@/components/dashboard/ui/icons";
import { lastEntryDate } from "@/lib/last-entry";
import { type TicketingMode } from "@/lib/ticketing";
import { FORM_INPUT, FORM_LABEL, TEXT_LINK } from "@/components/dashboard/editor/form-styles";
import {
  openPicker,
  PICKER_INPUT,
  PICKER_VALUE_HIDDEN,
  pickerDate,
  PickerText,
  pickerTime,
} from "@/components/dashboard/editor/PickerInput";
import { errorId, LAST_ENTRY_DATE_ID, LAST_ENTRY_HINT_ID, LAST_ENTRY_LABEL_ID } from "@/components/dashboard/editor/editor-ids";
import type { Dispatch, RefObject, SetStateAction } from "react";
import { fieldError as fieldErrorOf, invalidProps as invalidPropsOf } from "@/components/dashboard/editor/field-errors";

/**
 * The event's dates: Starts and Ends (a date and a time each, in the venue's zone), then the optional last entry
 * (a time; an event of 24 hours or more asks for its date too) and the note said when the zone changes. The values
 * are the editor's (it builds the save from them); this draws them.
 */
export function DateFields({
  zoneName,
  start,
  setStart,
  end,
  setEnd,
  errors,
  clearErrors,
  manage,
  showLastEntry,
  setShowLastEntry,
  lastEntryDated,
  lastEntryTime,
  setLastEntryTime,
  lastEntryDay,
  setLastEntryDay,
  lastEntryClearable,
  setLastEntryPartial,
  lastEntryRef,
  lastEntryDayRef,
  lastEntryClearRef,
  ticketingMode,
  zoneNote,
}: {
  zoneName: string;
  start: { date: string; time: string };
  setStart: Dispatch<SetStateAction<{ date: string; time: string }>>;
  end: { date: string; time: string };
  setEnd: Dispatch<SetStateAction<{ date: string; time: string }>>;
  errors: Record<string, string>;
  clearErrors: (...keys: string[]) => void;
  /** The Manage event page: last entry is always shown there (on the steps it waits behind its own button). */
  manage: boolean;
  showLastEntry: boolean;
  setShowLastEntry: Dispatch<SetStateAction<boolean>>;
  lastEntryDated: boolean;
  lastEntryTime: string;
  setLastEntryTime: Dispatch<SetStateAction<string>>;
  lastEntryDay: string;
  setLastEntryDay: Dispatch<SetStateAction<string>>;
  lastEntryClearable: boolean;
  setLastEntryPartial: Dispatch<SetStateAction<{ time: boolean; date: boolean }>>;
  lastEntryRef: RefObject<HTMLInputElement | null>;
  lastEntryDayRef: RefObject<HTMLInputElement | null>;
  lastEntryClearRef: RefObject<HTMLButtonElement | null>;
  ticketingMode: TicketingMode;
  zoneNote: string;
}) {
  const invalidProps = (key: string) => invalidPropsOf(errors, key);
  const fieldError = (name: string) => fieldErrorOf(errors, name);

  /** Last entry's inputs' description: the hint, and the error while there is one. */
  const lastEntryDescribedBy = {
    "aria-invalid": errors.lastEntry ? true : undefined,
    "aria-describedby": errors.lastEntry ? `${LAST_ENTRY_HINT_ID} ${errorId("lastEntry")}` : LAST_ENTRY_HINT_ID,
  } as const;

  /** Whether a last entry input now holds a partly typed value (validity.badInput), so Clear is offered for it. */
  function notePartialLastEntry(part: "time" | "date", input: HTMLInputElement) {
    const bad = input.validity.badInput;
    setLastEntryPartial((prev) => (prev[part] === bad ? prev : { ...prev, [part]: bad }));
  }

  /**
   * Clear: no last entry. A partly typed value isn't in state (it reads as ""), so the inputs are emptied too.
   * With a mouse or trackpad, focus goes back to the input to type another; on touch it stays on Clear, since
   * focusing a time input there opens its picker again (iOS).
   */
  function clearLastEntry() {
    if (!lastEntryClearable) return;
    if (lastEntryRef.current) lastEntryRef.current.value = "";
    if (lastEntryDayRef.current) lastEntryDayRef.current.value = "";
    setLastEntryTime("");
    setLastEntryDay("");
    setLastEntryPartial({ time: false, date: false });
    clearErrors("lastEntry");
    const finePointer = typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
    if (finePointer) (lastEntryDated ? lastEntryDayRef : lastEntryRef).current?.focus();
  }

  const lastEntryTimeInput = (
    <input
      ref={lastEntryRef}
      id="lastEntry"
      type="time"
      aria-label={lastEntryDated ? "Last entry time" : undefined}
      value={lastEntryTime}
      {...lastEntryDescribedBy}
      onChange={(e) => {
        const time = e.target.value;
        setLastEntryTime(time);
        // A first time for an event that asks for the date too: on the day a time alone would give, to change.
        if (lastEntryDated && time && !lastEntryDay) setLastEntryDay(lastEntryDate(start, time) ?? "");
        notePartialLastEntry("time", e.currentTarget);
        clearErrors("lastEntry");
      }}
      onBlur={(e) => notePartialLastEntry("time", e.currentTarget)}
      onKeyUp={(e) => notePartialLastEntry("time", e.currentTarget)}
      className={`${FORM_INPUT} min-w-0 ${lastEntryDated ? "" : "w-32 sm:w-40"}`.trim()}
    />
  );

  return (
    <>
      <div className="flex flex-col gap-4">
        <fieldset className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <legend className="sr-only">Starts ({zoneName})</legend>
          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor="start-date" className={FORM_LABEL}>
              Starts · date
            </label>
            <div className="relative">
              <input
                id="start-date"
                type="date"
                {...invalidProps("start")}
                value={start.date}
                onChange={(e) => setStart((s) => ({ ...s, date: e.target.value }))}
                onClick={openPicker}
                className={`${FORM_INPUT} peer h-[38px] min-w-0 pl-11 font-mono text-sm ${PICKER_INPUT} ${start.date ? PICKER_VALUE_HIDDEN : ""}`}
              />
              <CalendarIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-foreground" />
              <PickerText value={pickerDate(start.date)} className="left-[45px]" />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor="start-time" className={FORM_LABEL}>
              Time
            </label>
            <div className="relative">
              <input
                id="start-time"
                type="time"
                aria-label="Start time"
                {...invalidProps("start")}
                value={start.time}
                onChange={(e) => setStart((s) => ({ ...s, time: e.target.value }))}
                onClick={openPicker}
                className={`${FORM_INPUT} peer h-9 min-w-0 font-mono text-sm ${PICKER_INPUT} ${start.time ? PICKER_VALUE_HIDDEN : ""}`}
              />
              <PickerText value={pickerTime(start.time)} className="left-[17px]" />
            </div>
          </div>
          <div className="sm:col-span-2 empty:hidden">{fieldError("start")}</div>
        </fieldset>
        <fieldset className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <legend className="sr-only">Ends ({zoneName})</legend>
          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor="end-date" className={FORM_LABEL}>
              Ends · date
            </label>
            <div className="relative">
              <input
                id="end-date"
                type="date"
                {...invalidProps("end")}
                value={end.date}
                onChange={(e) => setEnd((s) => ({ ...s, date: e.target.value }))}
                onClick={openPicker}
                className={`${FORM_INPUT} peer h-[38px] min-w-0 pl-11 font-mono text-sm ${PICKER_INPUT} ${end.date ? PICKER_VALUE_HIDDEN : ""}`}
              />
              <CalendarIcon className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-foreground" />
              <PickerText value={pickerDate(end.date)} className="left-[45px]" />
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <label htmlFor="end-time" className={FORM_LABEL}>
              Time
            </label>
            <div className="relative">
              <input
                id="end-time"
                type="time"
                aria-label="End time"
                {...invalidProps("end")}
                value={end.time}
                onChange={(e) => setEnd((s) => ({ ...s, time: e.target.value }))}
                onClick={openPicker}
                className={`${FORM_INPUT} peer h-9 min-w-0 font-mono text-sm ${PICKER_INPUT} ${end.time ? PICKER_VALUE_HIDDEN : ""}`}
              />
              <PickerText value={pickerTime(end.time)} className="left-[17px]" />
            </div>
          </div>
          <div className="sm:col-span-2 empty:hidden">{fieldError("end")}</div>
        </fieldset>
        {/* Last entry: a time; an event of 24 hours or more asks for its date too (as Starts and Ends, a
                  group named by the label with the inputs named on their own). */}
        {!(manage || showLastEntry || errors.lastEntry) ? (
          <button
            type="button"
            onClick={() => {
              setShowLastEntry(true);
              // Into the field it opened, once it's there.
              requestAnimationFrame(() => document.getElementById(lastEntryDated ? LAST_ENTRY_DATE_ID : "lastEntry")?.focus());
            }}
            className={TEXT_LINK}
          >
            + Last entry (optional)
          </button>
        ) : (
        <div
          role={lastEntryDated ? "group" : undefined}
          aria-labelledby={lastEntryDated ? LAST_ENTRY_LABEL_ID : undefined}
          className="flex min-w-0 flex-col gap-1"
        >
          <label id={LAST_ENTRY_LABEL_ID} htmlFor={lastEntryDated ? LAST_ENTRY_DATE_ID : "lastEntry"} className={FORM_LABEL}>
            Last entry ({zoneName}, optional)
          </label>
          <div className="flex flex-wrap items-center gap-x-3">
            {lastEntryDated ? (
              <div className="grid w-full grid-cols-1 gap-4 sm:grid-cols-2">
                <input
                  ref={lastEntryDayRef}
                  id={LAST_ENTRY_DATE_ID}
                  type="date"
                  aria-label="Last entry date"
                  min={start.date}
                  max={end.date}
                  value={lastEntryDay}
                  {...lastEntryDescribedBy}
                  onChange={(e) => {
                    setLastEntryDay(e.target.value);
                    notePartialLastEntry("date", e.currentTarget);
                    clearErrors("lastEntry");
                  }}
                  onBlur={(e) => notePartialLastEntry("date", e.currentTarget)}
                  onKeyUp={(e) => notePartialLastEntry("date", e.currentTarget)}
                  className={`${FORM_INPUT} min-w-0`}
                />
                {lastEntryTimeInput}
              </div>
            ) : (
              lastEntryTimeInput
            )}
            {/* A time input can't be emptied on iOS: Clear does it. Always there (aria-disabled with nothing to
                      clear), so the row doesn't shift and focus has somewhere to stay (clearLastEntry). The text
                      lines up 12px after the input; its target is 44px wide. */}
            <button
              ref={lastEntryClearRef}
              type="button"
              aria-label="Clear last entry"
              aria-disabled={lastEntryClearable ? undefined : true}
              onClick={clearLastEntry}
              className="-ml-2 inline-flex min-h-11 min-w-11 items-center justify-center px-2 text-sm text-foreground underline underline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:no-underline"
            >
              Clear
            </button>
          </div>
          <p id={LAST_ENTRY_HINT_ID} className="text-xs leading-4 text-muted">
            {ticketingMode === "external"
              ? "The latest time people can get in. Shown on the event page."
              : "The latest time people can get in. Shown on tickets and the event page."}
          </p>
          {fieldError("lastEntry")}
        </div>
        )}
      </div>
      {/* Always there (never display:none), so it's announced when its text changes; out of the
                layout while empty (sr-only), so the card's gap doesn't count it. */}
      <p data-zone-note="" aria-live="polite" className="-mt-1 text-sm text-foreground empty:sr-only">
        {zoneNote}
      </p>
    </>
  );
}
