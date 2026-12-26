/**
 * The sales tracker's rules, shared by the page and the server
 * (docs/architecture.md, "Sales tracker"): the stages, what to do next for
 * each person and when, and what counts towards a day's target.
 */
export const SALES_TRACKS = ["host", "sponsor", "funding"] as const;
export type SalesTrack = (typeof SALES_TRACKS)[number];
export const TRACK_LABELS: Record<SalesTrack, string> = { host: "Hosts", sponsor: "Sponsors", funding: "Funding" };

export const SALES_STAGES = ["todo", "contacted", "talking", "won", "closed"] as const;
export type SalesStage = (typeof SALES_STAGES)[number];
export const STAGE_LABELS: Record<SalesStage, string> = {
  todo: "To contact",
  contacted: "Contacted",
  talking: "Talking",
  won: "Won",
  closed: "Closed",
};

export const SALES_LOG_KINDS = ["email", "call", "message", "meeting", "reply", "note"] as const;
export type SalesLogKind = (typeof SALES_LOG_KINDS)[number];
export const LOG_LABELS: Record<SalesLogKind, string> = {
  email: "We emailed",
  call: "We called",
  message: "We messaged",
  meeting: "We met",
  reply: "They replied",
  note: "Note",
};

export interface SalesPerson {
  id: string;
  name: string;
  org: string;
  email: string;
  link: string;
  track: SalesTrack;
  stage: SalesStage;
  nextStep: string;
  /** YYYY-MM-DD, a Melbourne day. */
  nextDate: string | null;
  emailSource: string;
  notes: string;
  doNotContact: boolean;
  createdAt: string;
}

export interface SalesLogEntry {
  id: string;
  personId: string;
  kind: SalesLogKind;
  note: string;
  createdAt: string;
  /** The same for every entry of one email read from Gmail: one to several people has an entry each. */
  emailKey?: string | null;
}

export type SalesTargets = Record<SalesTrack, number>;

export interface SalesBoard {
  people: SalesPerson[];
  /** Oldest first. */
  log: SalesLogEntry[];
  targets: SalesTargets;
  /** The Gmail link; left out while it's switched off. */
  mail?: SalesMailStatus;
}

export interface SalesMailbox {
  id: string;
  email: string;
  /** `reconnect`: Google stopped accepting it. `failed`: the last check didn't finish, and is tried again. */
  problem: "reconnect" | "failed" | null;
  checkedAt: string | null;
  /** The last good check is over an hour old. */
  stale: boolean;
}

/** Someone we emailed about sales who isn't in the tracker. */
export interface SalesFound {
  id: string;
  email: string;
  name: string;
  org: string;
  track: SalesTrack;
  summary: string;
}

export interface SalesMailStatus {
  /** Whether Claude sorts replies and looks for sales emails. */
  sorting: boolean;
  /** Since when Claude couldn't sort them, once that's over an hour; else null. The emails themselves are still read. */
  sortingDownSince: string | null;
  mailboxes: SalesMailbox[];
  found: SalesFound[];
}

/** The fields an admin can set on a person. */
export type SalesPersonInput = Omit<SalesPerson, "id" | "createdAt">;

export const MAX_PASTED_PEOPLE = 300;

const DAY_MS = 86_400_000;
const MELBOURNE_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Melbourne", year: "numeric", month: "2-digit", day: "2-digit" });

/** The Melbourne day of a moment, YYYY-MM-DD. */
export function salesDay(at: string | number | Date): string {
  return MELBOURNE_DAY.format(new Date(at));
}

/** `day` (YYYY-MM-DD) plus `days`. */
export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** What a person is called on screen: their business, their name or their address. */
export const personTitle = (person: Pick<SalesPerson, "name" | "org" | "email">) => person.org || person.name || person.email;

/** Days after the first message that the two follow-ups are due. */
export const FOLLOW_UP_DAYS = [4, 11] as const;
/** Days without anything before we check in with someone we're talking to. */
export const CHECK_IN_DAYS = 7;

const OUTREACH: ReadonlySet<SalesLogKind> = new Set(["email", "call", "message", "meeting"]);
export const isOutreach = (kind: SalesLogKind) => OUTREACH.has(kind);

export type SalesAction = "write" | "add-email" | "reply" | "step" | "close";

export interface NextStep {
  /** YYYY-MM-DD; due when it's today or earlier. */
  day: string;
  action: SalesAction;
  /** The button's words. */
  what: string;
  why: string;
}

/**
 * What to do next for one person, or null when there's nothing (won, closed
 * or do not contact). `log` is theirs, oldest first. A reply comes first, then
 * a date an admin set; someone who hasn't answered gets two follow-ups, then stop.
 */
export function nextStep(person: SalesPerson, log: readonly SalesLogEntry[]): NextStep | null {
  if (person.doNotContact || person.stage === "won" || person.stage === "closed") return null;
  const contact = log.filter((entry) => entry.kind !== "note");
  const latest = contact.at(-1);
  if (person.nextDate) {
    return { day: person.nextDate, action: "step", what: "Open", why: person.nextStep || "Check in" };
  }
  if (latest?.kind === "reply") {
    return { day: salesDay(latest.createdAt), action: "reply", what: "Reply", why: latest.note || "They wrote back" };
  }
  const ours = contact.filter((entry) => isOutreach(entry.kind));
  if (ours.length === 0) {
    const day = salesDay(person.createdAt);
    return person.email
      ? { day, action: "write", what: "Write email", why: "Not contacted yet" }
      : { day, action: "add-email", what: "Add email", why: "No email address yet" };
  }
  const [first, last] = [salesDay(ours[0].createdAt), salesDay(ours[ours.length - 1].createdAt)];
  if (person.stage === "talking" || contact.some((entry) => entry.kind === "reply")) {
    return { day: addDays(last, CHECK_IN_DAYS), action: "write", what: "Check in", why: `Nothing for ${CHECK_IN_DAYS} days` };
  }
  if (ours.length === 1) return { day: addDays(first, FOLLOW_UP_DAYS[0]), action: "write", what: "Follow up", why: "No reply yet" };
  if (ours.length === 2) {
    const day = [addDays(first, FOLLOW_UP_DAYS[1]), addDays(last, 3)].sort()[1];
    return { day, action: "write", what: "Last follow-up", why: "No reply to two tries" };
  }
  return { day: addDays(last, CHECK_IN_DAYS), action: "close", what: "Close", why: `No reply to ${ours.length} tries. Time to stop` };
}

/** Each person's log, oldest first. */
export function logByPerson(log: readonly SalesLogEntry[]): Map<string, SalesLogEntry[]> {
  const map = new Map<string, SalesLogEntry[]>();
  for (const entry of log) {
    const list = map.get(entry.personId);
    if (list) list.push(entry);
    else map.set(entry.personId, [entry]);
  }
  for (const list of map.values()) list.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return map;
}

export interface DueStep {
  person: SalesPerson;
  step: NextStep;
}

export interface TrackSummary {
  /** People first contacted today: what the target counts. */
  contactedToday: number;
  /** Due now: replies first, then the longest overdue. */
  due: DueStep[];
  /** Due on a later day, soonest first. */
  later: DueStep[];
  won: number;
}

/** One column of the page: a track's day. */
export function trackSummary(board: Pick<SalesBoard, "people" | "log">, track: SalesTrack, today: string): TrackSummary {
  const logs = logByPerson(board.log);
  const summary: TrackSummary = { contactedToday: 0, due: [], later: [], won: 0 };
  for (const person of board.people) {
    if (person.track !== track) continue;
    const log = logs.get(person.id) ?? [];
    const first = log.find((entry) => isOutreach(entry.kind));
    if (first && salesDay(first.createdAt) === today) summary.contactedToday += 1;
    if (person.stage === "won") summary.won += 1;
    const step = nextStep(person, log);
    if (step) (step.day <= today ? summary.due : summary.later).push({ person, step });
  }
  // A reply, a date someone set and a follow-up all come before a first email.
  const rank = ({ step, person }: DueStep) => (step.action === "reply" ? 0 : step.action === "step" ? 1 : person.stage !== "todo" ? 2 : step.action === "write" ? 3 : 4);
  const byDay = (a: DueStep, b: DueStep) => a.step.day.localeCompare(b.step.day) || personTitle(a.person).localeCompare(personTitle(b.person));
  summary.due.sort((a, b) => rank(a) - rank(b) || byDay(a, b));
  summary.later.sort(byDay);
  return summary;
}

/** Sales emails sent today and this week (Monday to Sunday, Melbourne), and this week's replies. One email to several people counts once. */
export function emailCounts(log: readonly SalesLogEntry[], today: string): { today: number; week: number; replies: number } {
  const monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
  const counts = { today: 0, week: 0, replies: 0 };
  const seen = new Set<string>();
  for (const entry of log) {
    const day = salesDay(entry.createdAt);
    if (day < monday || day > today) continue;
    if (entry.kind === "reply") counts.replies += 1;
    if (entry.kind !== "email" || (entry.emailKey && seen.has(entry.emailKey))) continue;
    if (entry.emailKey) seen.add(entry.emailKey);
    counts.week += 1;
    if (day === today) counts.today += 1;
  }
  return counts;
}

/** Text still holding a [gap] to fill in. */
export const hasGap = (text: string) => /\[[^\]\n]+\]/.test(text);

/** People from a pasted list or spreadsheet: a line each, with an address, a link, a business and a name in any order after the first. */
export function parsePastedPeople(text: string): { name: string; org: string; email: string; link: string }[] {
  const seen = new Set<string>();
  const people: { name: string; org: string; email: string; link: string }[] = [];
  for (const line of text.split("\n")) {
    const cells = line.split(/\t|,/).map((cell) => cell.trim()).filter(Boolean);
    if (cells.length === 0 || /^(business|name|organisation|email)$/i.test(cells[0])) continue;
    const email = (cells.find((cell) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cell)) ?? "").toLowerCase();
    const link = cells.find((cell) => !/^[^\s@]+@[^\s@]+$/.test(cell) && /^(https?:\/\/|www\.|@)|^[\w-]+(\.[\w-]+)+(\/|$)/i.test(cell)) ?? "";
    const words = cells.filter((cell) => cell.toLowerCase() !== email && cell !== link);
    if (email && seen.has(email)) continue;
    if (email) seen.add(email);
    if (!email && words.length === 0) {
      if (link) people.push({ org: link.slice(0, 200), name: "", email, link: link.slice(0, 500) });
      continue;
    }
    people.push({ org: (words[0] ?? "").slice(0, 200), name: (words[1] ?? "").slice(0, 200), email, link: link.slice(0, 500) });
  }
  return people;
}
