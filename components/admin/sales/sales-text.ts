import type { NextStep } from "@/lib/sales";

const DAY = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** A YYYY-MM-DD day as "Fri 8 Jan". */
export const dayText = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`)).replace(",", "");

/** A step's reason and when it's due. A first email has no due day: it's only waiting its turn. */
export const stepText = (step: NextStep, today: string, first: string) =>
  step.action === "add-email" || step.what === "Write email" ? first : `${first} · ${dueText(step.day, today)}`;

/** When a step is due, from today: "Today", "3 days late" or "Fri 8 Jan". */
export function dueText(day: string, today: string): string {
  const late = Math.round((Date.parse(today) - Date.parse(day)) / 86_400_000);
  if (late === 0) return "Today";
  if (late > 0) return `${late} ${late === 1 ? "day" : "days"} late`;
  return dayText(day);
}
