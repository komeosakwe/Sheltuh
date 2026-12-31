import { ApiError } from "@/lib/api/client";
import { isPersonChanged } from "@/lib/api/sales";
import { formatAud } from "@/lib/format";
import {
  addDays,
  CLOSE_REASON_LABELS,
  EVENT_SOON_DAYS,
  isScheduledEmail,
  needsYou,
  personTitle,
  type SalesAdmin,
  type SalesCard,
  type SalesEventCycle,
  type SalesPerson,
  type SalesTask,
  type SalesTodo,
  type SalesTrack,
  type SalesWhose,
} from "@/lib/sales";
import { actionErrorText } from "../action-error";

/** The sales pages' words for days, money, steps and people (docs/design/sales-crm.md). */

const DAY = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const DAY_YEAR = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const TIME = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", hour: "numeric", minute: "2-digit", hour12: true });
const DAY_MS = 86_400_000;

/** A YYYY-MM-DD day as "Fri 8 Jan". */
export const dayText = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`)).replaceAll(",", "");

/** "Fri 8 Jan", with the year when it's more than half a year from `today`. */
export const datedText = (day: string, today: string) =>
  Math.abs(Date.parse(day) - Date.parse(today)) < 183 * DAY_MS ? dayText(day) : DAY_YEAR.format(new Date(`${day}T00:00:00Z`)).replaceAll(",", "");

/** A moment as Melbourne's "9:10 am". */
export const clockText = (at: string | number) => TIME.format(new Date(at));

/** When a step is due, from today: "Today", "3 days late" or "Fri 8 Jan". */
export function dueText(day: string, today: string): string {
  const late = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (late === 0) return "Today";
  if (late > 0) return `${late} ${late === 1 ? "day" : "days"} late`;
  return datedText(day, today);
}

/** When someone's event is, beside its badge: "Winter Market, Sat 16 Jan, in 12 days". Nothing when we know of none. */
export function eventText({ on, days, name }: SalesEventCycle, today: string): string {
  if (on === null || days === null) return "";
  const away = Math.abs(days);
  // Their account's event that started before today and is still on.
  const when = days === 0 ? (on < today ? "on now" : "today") : days > 0 ? (days === 1 ? "tomorrow" : `in ${days} days`) : days === -1 ? "yesterday" : `${away} days ago`;
  return [name, on < today && days === 0 ? `Started ${datedText(on, today)}` : datedText(on, today), when].filter(Boolean).join(", ");
}

/** How Today puts people in order, in one line. */
export const TODAY_ORDER = `Replies first, then anyone with an event in the next ${EVENT_SOON_DAYS / 7} weeks or just after one, then the longest overdue.`;

/** The same day `months` later, or the month's last when it hasn't got one. */
export function addMonths(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0));
  return addDays(last.toISOString().slice(0, 10), Math.min(date, last.getUTCDate()) - last.getUTCDate());
}

/** Whole dollars: "A$1,900". What people are worth is a guess, so cents would say too much. */
export const dollarsText = (cents: number) => formatAud(Math.round(cents / 100) * 100);

/** Whole dollars that fit on a card: short from A$100,000 ("A$120k", "A$1.5m"). */
export function shortDollars(cents: number): string {
  const thousands = Math.round(cents / 100_000);
  if (thousands >= 1000) return `A$${(thousands / 1000).toFixed(1).replace(/\.0$/, "")}m`;
  return cents >= 10_000_000 ? `A$${thousands}k` : dollarsText(cents);
}

/** "1 person", "12 people". */
export const peopleText = (count: number) => `${count.toLocaleString("en-AU")} ${count === 1 ? "person" : "people"}`;

/** A name that's to fit in a toast: up to 40 letters, then "…". */
export const shortName = (person: Pick<SalesPerson, "name" | "org" | "email">) => {
  const title = personTitle(person);
  return title.length > 40 ? `${title.slice(0, 39).trimEnd()}…` : title;
};

/** A website or a handle as an address to open; null for anything that isn't plainly one. */
export function linkHref(link: string): string | null {
  const text = link.trim();
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^@[\w.]+$/.test(text)) return `https://www.instagram.com/${text.slice(1)}`;
  return /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(text) ? `https://${text}` : null;
}

/** A number to call; null for anything that isn't plainly one ("ask at the bar"). */
export const phoneHref = (phone: string): string | null => (/^[+\d][\d\s()-]{5,}$/.test(phone.trim()) ? `tel:${phone.replace(/[^\d+]/g, "")}` : null);

/** Who to talk to, when the title is their business. */
export const contactName = (person: Pick<SalesPerson, "name" | "org">) => (person.org ? person.name : "");

/** A track with nobody in it. */
export const NOBODY_YET: Record<SalesTrack, string> = { host: "No hosts yet", venue: "No venues yet", sponsor: "No sponsors yet", funding: "No funders yet" };

/** What each admin is called on screen: their first name, or all of it when two share one. */
export function adminNames(admins: readonly SalesAdmin[]): ReadonlyMap<string, string> {
  const first = (admin: SalesAdmin) => admin.name.split(/\s+/)[0];
  return new Map(admins.map((admin) => [admin.id, admins.some((other) => other.id !== admin.id && first(other) === first(admin)) ? admin.name : first(admin)]));
}

/** Whose people a filter leaves, for "Nothing for {…} today." */
export const whoseText = (whose: SalesWhose, me: string, names: ReadonlyMap<string, string>) => (whose === me ? "you" : (names.get(whose) ?? "them"));

/** A step in a few words: its button's, or for a reminder or a deadline, what it's about. */
export const stepLabel = (task: SalesTask) => (task.what === "Open" ? task.why : task.what);

const isCheckIn = (task: SalesTask) => task.what === "Check in";

/** A step with how long it's been quiet: "Check in, quiet 9 days". */
export const stepLine = (task: SalesTask) => (isCheckIn(task) ? `${task.what}, ${task.why.toLowerCase()}` : stepLabel(task));

/** The reminder someone set: "Reminder: today. Send the venue list.", or for an email planned for a day, "Email scheduled for Wed 27 Jan." */
export function reminderText(person: Pick<SalesPerson, "nextDate" | "nextStep" | "email">, today: string): string {
  const { nextDate, nextStep } = person;
  if (!nextDate) return "";
  const when = nextDate === today ? "today" : datedText(nextDate, today);
  if (isScheduledEmail(person)) return `Email scheduled for ${when}.`;
  return `Reminder: ${when}.${nextStep ? ` ${nextStep}` : ""}`;
}

export const isLate = (task: SalesTask, today: string) => task.day < today;

/** Why a card needs you, in the fewest words. */
export function needText({ person, task }: SalesTodo, today: string): string {
  if (task.action === "reply") return "They replied";
  if (task.action === "move" || isCheckIn(task) || task.about === "event") return task.why;
  const late = isLate(task, today);
  if (task.about === "deadline") return late ? task.why : `Deadline ${dayText(task.day)}`;
  if (late) return dueText(task.day, today);
  if (person.stage === "closed") return "Ask again today";
  return task.about === "reminder" && task.action !== "write" ? "Reminder today" : `${stepLabel(task)} today`;
}

/** Why someone's closed: "Price", "Ask again Tue 6 Apr". Nothing for people closed before reasons were asked for. */
export function closedText(person: Pick<SalesPerson, "closeReason" | "closeNote" | "askAgainOn">, today: string): string {
  if (person.closeReason === "not_now" && person.askAgainOn) return `Ask again ${datedText(person.askAgainOn, today)}`;
  return person.closeNote || CLOSE_REASON_LABELS[person.closeReason];
}

/** What the List says is next: the step and `when`, or why they're closed. Null for nothing. */
export function nextText(person: SalesCard, task: SalesTask | null, today: string): { text: string; when?: string; needsYou: boolean } | null {
  if (person.doNotContact) return { text: "Do not contact", needsYou: false };
  if (!task || (person.stage === "closed" && task.from > today)) {
    if (person.stage === "closed" && person.closeReason === "not_now" && person.askAgainOn) return { text: "Ask again", when: datedText(person.askAgainOn, today), needsYou: false };
    const text = person.stage === "closed" ? closedText(person, today) : "";
    return text ? { text, needsYou: false } : null;
  }
  const waiting = needsYou({ person, task }, today);
  // A first email is only waiting its turn, so it has no day.
  if (!waiting && task.from <= today) return { text: stepLabel(task), needsYou: false };
  if (waiting && isCheckIn(task)) return { text: stepLine(task), needsYou: true };
  const when = dueText(task.day, today);
  return { text: `${stepLabel(task)},`, when: when === "Today" ? "today" : when, needsYou: waiting };
}

const CHANGED = "Someone else changed them just now. Check what’s here, then try again.";
export const GONE = "This person isn’t in sales any more.";
export const isGone = (err: unknown) => err instanceof ApiError && err.status === 404;

/** Why something wasn't saved or loaded: a field's own error, and the server's words when sales is switched off (503). */
export function salesErrorText(err: unknown, fallback: string): string {
  if (isPersonChanged(err)) return CHANGED;
  if (isGone(err)) return GONE;
  if (err instanceof ApiError) {
    const [field] = Object.values(err.fieldErrors ?? {});
    if (field) return field;
    if (err.status === 503 && typeof err.body?.error === "string") return err.body.error;
  }
  return actionErrorText(err, fallback);
}

/** The same once their record has closed: who it was, `what` ("the reminder wasn’t saved") and why. */
export function unsavedText(person: SalesCard, what: string, err: unknown): string {
  const name = shortName(person);
  if (isPersonChanged(err)) return `Someone else changed ${name} just now, so ${what}. Try again from their record.`;
  if (isGone(err)) return `${name} isn’t in sales any more, so ${what}.`;
  return `${name}: ${what}. ${salesErrorText(err, "Try again from their record.")}`;
}
