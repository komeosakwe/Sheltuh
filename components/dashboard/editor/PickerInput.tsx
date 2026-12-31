import { type MouseEvent } from "react";

/**
 * The date and time inputs as the frames draw them (the calendar icon ours, on the left; no clock): the browser's own
 * picker button is hidden, and a click anywhere on the input opens its picker instead. Typing works as before.
 */
export const PICKER_INPUT = "[&::-webkit-calendar-picker-indicator]:hidden";
export function openPicker(event: MouseEvent<HTMLInputElement>) {
  try {
    event.currentTarget.showPicker?.();
  } catch {
    // Not allowed here (a cross-origin frame) or not supported: the input still takes typing.
  }
}

/**
 * A date or time input with a value, while it isn't focused: its own text (the browser's "08/01/2027", "08:00 PM") is
 * hidden, and PickerText draws the value as the frames write it ("Fri 8 Jan 2027", "8:00 pm"). Focused, the input's
 * own segments show again, to type in. Screen readers read the input itself.
 */
export const PICKER_VALUE_HIDDEN = "[&:not(:focus)]:text-transparent";
export const PICKER_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const PICKER_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2027-01-08" → "Fri 8 Jan 2027" (a calendar date: no zone); "" for anything else. */
export function pickerDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return "";
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return `${PICKER_DAYS[weekday]} ${day} ${PICKER_MONTHS[month - 1]} ${year}`;
}

/** "20:00" → "8:00 pm", "00:30" → "12:30 am"; "" for anything else. */
export function pickerTime(value: string): string {
  const match = /^(\d{2}):(\d{2})/.exec(value);
  if (!match) return "";
  const hours = Number(match[1]);
  return `${hours % 12 || 12}:${match[2]} ${hours < 12 ? "am" : "pm"}`;
}

/** The value drawn over its input (PICKER_VALUE_HIDDEN), at the input's text position; gone while the input has focus. */
export function PickerText({ value, className }: { value: string; className: string }) {
  if (!value) return null;
  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute top-1/2 -translate-y-1/2 font-mono text-sm leading-[1.3] whitespace-nowrap text-foreground peer-focus:hidden ${className}`}
    >
      {value}
    </span>
  );
}
