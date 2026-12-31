import { weekStart } from "./analytics-format";
import { calculateBookingFeeCents } from "./fees";
import type { EventCategory } from "./types";

/**
 * The sales tracker's rules, shared by the page and the server
 * (docs/architecture.md, "Sales tracker"): the tracks and their columns, what
 * to do next for each person and when, what counts towards a day's target,
 * and the numbers. Nothing here reads the clock: `today` is a Melbourne day.
 */
export const SALES_TRACKS = ["host", "venue", "sponsor", "funding"] as const;
export type SalesTrack = (typeof SALES_TRACKS)[number];
export const TRACK_LABELS: Record<SalesTrack, string> = { host: "Hosts", venue: "Venues", sponsor: "Sponsors", funding: "Funding" };

export const SALES_STAGES = ["todo", "contacted", "talking", "won", "closed"] as const;
export type SalesStage = (typeof SALES_STAGES)[number];
export const STAGE_LABELS: Record<SalesStage, string> = {
  todo: "To contact",
  contacted: "Contacted",
  talking: "Talking",
  won: "Won",
  closed: "Closed",
};

/** Where in Talking someone is up to; "" is Talking itself. */
export const SALES_STEPS = ["", "agreed", "listed", "visit", "trial", "proposal", "applied"] as const;
export type SalesStep = (typeof SALES_STEPS)[number];

/** A column of a track's board: a stage, or a step inside Talking. */
export type SalesColumnKey = "todo" | "contacted" | "talking" | Exclude<SalesStep, ""> | "won" | "closed";

export const SALES_SOURCES = ["", "introduction", "met", "cold", "inbound"] as const;
export type SalesSource = (typeof SALES_SOURCES)[number];
export const SOURCE_LABELS: Record<SalesSource, string> = {
  "": "Not set",
  introduction: "Introduction",
  met: "Met in person",
  cold: "Cold",
  inbound: "They came to us",
};

export const SALES_CLOSE_REASONS = ["", "no_reply", "not_now", "other_provider", "price", "no_fit", "other"] as const;
export type SalesCloseReason = (typeof SALES_CLOSE_REASONS)[number];
/** "" is someone closed before reasons were asked for: show nothing. */
export const CLOSE_REASON_LABELS: Record<SalesCloseReason, string> = {
  "": "",
  no_reply: "No reply",
  not_now: "Not now",
  other_provider: "Uses someone else",
  price: "Price",
  no_fit: "Not a fit",
  other: "Other",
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
  /** Who `email` reaches, like "CEO" or "Bookings"; "" for none. */
  emailLabel: string;
  notes: string;
  doNotContact: boolean;
  createdAt: string;
  /** Only while `stage` is talking, and only one the track has. */
  step: SalesStep;
  /** These three only while closed; `askAgainOn` (YYYY-MM-DD) only for "not_now". */
  closeReason: SalesCloseReason;
  closeNote: string;
  askAgainOn: string | null;
  phone: string;
  /** An admin's id. */
  ownerId: string | null;
  /** How we came to know them; `emailSource` is where the address was found. */
  source: SalesSource;
  eventType: EventCategory | "";
  /** YYYY-MM, or "". */
  eventMonth: string;
  expectedTickets: number | null;
  ticketPriceCents: number | null;
  /** Not for hosts, whose value is worked out: read it with `personValueCents`. */
  valueCents: number | null;
  /** YYYY-MM-DD. */
  deadline: string | null;
  /** Their account on Sheltüh. */
  organiserId: string | null;
  /** Their next event as we were told it: its day (YYYY-MM-DD), and what it's called and where it's listed, each or "". Once the day has passed it's their last one. */
  eventOn: string | null;
  eventName: string;
  eventLink: string;
}

/** What's been done with someone, without their whole history. Entries removed from it don't count. */
export interface SalesActivity {
  /** Emails, calls, messages and meetings. Someone moved past To contact with nothing logged by that day counts as one. */
  tries: number;
  emails: number;
  /** The first and last of `tries`. */
  contactedAt: string | null;
  lastTryAt: string | null;
  replied: boolean;
  latest: { kind: Exclude<SalesLogKind, "note">; note: string; at: string } | null;
  /** The furthest column they've been in on this track; never closed. */
  reached: SalesColumnKey;
  /** When they came to the column they're in; null when that was before moves were recorded. */
  stageAt: string | null;
}

/** Their account on Sheltüh: totals only. */
export interface SalesAccount {
  name: string;
  /** False once it's closed. */
  approved: boolean;
  liveEvents: number;
  ticketsSold: number;
  /** YYYY-MM-DD, where the event is: the day the first live event starts, which is past while it's on. */
  nextEventOn: string | null;
  /** The day their latest published event ended. */
  lastEventOn: string | null;
}

/** A person as every view shows them. */
/** One of someone's other addresses: `email` stays their main one. Do not contact covers them all. */
export interface SalesAddress {
  id: string;
  email: string;
  /** Who it reaches; "" for none. */
  label: string;
  /** Where it was found, or who introduced us (Spam Act). */
  emailSource: string;
}

/** Names to choose from for an address; any other can be typed. */
export const SALES_EMAIL_LABELS = ["CEO", "Founder", "Owner", "Manager", "Booker", "Marketing", "Partnerships", "Accounts"] as const;
export const SALES_EMAIL_LABEL_MAX = 60;
/** The most other addresses someone can have (private.sales_emails_max). */
export const MAX_SALES_EMAILS = 10;

/** Every address someone has, the main one first. */
export function salesAddresses(person: Pick<SalesCard, "email" | "emailLabel" | "emailSource" | "emails">): (SalesAddress & { main: boolean })[] {
  const main = person.email ? [{ id: "main", email: person.email, label: person.emailLabel, emailSource: person.emailSource, main: true }] : [];
  return [...main, ...person.emails.map((other) => ({ ...other, main: false }))];
}

export interface SalesCard extends SalesPerson {
  /** Their other addresses, in order. None until 20261231000060_sales_named_emails.sql is applied. */
  emails: SalesAddress[];
  activity: SalesActivity;
  account: SalesAccount | null;
  /** On the board, `notes` is only the start of them. Their record has them whole. */
  notesCut?: true;
  /**
   * Who added them (their user id); null once that account is gone, and for
   * someone added before it was kept. Someone with only the sales role deletes,
   * or takes the do not contact mark off, only people it added (the API
   * refuses the rest); it marks anyone.
   */
  createdBy?: string | null;
}

export interface SalesLogEntry {
  id: string;
  personId: string;
  kind: SalesLogKind;
  note: string;
  createdAt: string;
  /** The same for every entry of one email read from Gmail: one to several people has an entry each. */
  emailKey?: string | null;
  /** The name of the admin who logged it; null for one read from Gmail, and once that admin's account is gone. */
  by: string | null;
}

/** Someone changing column. */
export interface SalesMove {
  id: string;
  /** Where to. */
  track: SalesTrack;
  stage: SalesStage;
  step: SalesStep;
  closeReason: SalesCloseReason;
  closeNote: string;
  at: string;
  /** The name of the admin who moved them; null when an email did, and once that admin's account is gone. */
  by: string | null;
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

export interface SalesAdmin {
  id: string;
  name: string;
}

/** Everything the four views need: GET /api/admin/sales/board. */
export interface SalesCrm {
  /** The caller's id, for "Mine". */
  me: string;
  /** By name. */
  admins: SalesAdmin[];
  /** Oldest first. */
  people: SalesCard[];
  targets: SalesTargets;
  /** This week's, Monday to Sunday in Melbourne. One email to several people counts once. */
  emails: { week: number; replies: number };
  /** The Gmail link; left out while it's switched off. */
  mail?: SalesMailStatus;
}

/** Someone being marked do not contact, or unmarked. */
export interface SalesMark {
  id: string;
  doNotContact: boolean;
  at: string;
  /** The name of the admin who did it; null when their email did, and once that admin's account is gone. */
  by: string | null;
}

/** One person with their history: GET /api/admin/sales/people/{id}. */
export interface SalesRecord {
  person: SalesCard;
  /** All oldest first. */
  log: SalesLogEntry[];
  moves: SalesMove[];
  marks: SalesMark[];
}

export interface SalesMailbox {
  id: string;
  email: string;
  /** `reconnect`: Google stopped accepting it. `failed`: the last check didn't finish, and is tried again. */
  problem: "reconnect" | "failed" | null;
  checkedAt: string | null;
  /** The last good check is over an hour old. */
  stale: boolean;
  /** Who linked it (their user id); null once their account is gone. Someone with only the sales role can disconnect only their own. */
  connectedBy: string | null;
}

/** Someone we emailed about sales who isn't in the tracker. */
export interface SalesFound {
  id: string;
  email: string;
  name: string;
  org: string;
  track: SalesTrack;
  summary: string;
  /**
   * The mailbox they were found in, for an admin, who sees every mailbox's
   * offers; null when that isn't known. Left out for someone with only the
   * sales role, who sees only those from mailboxes it linked.
   */
  foundIn?: string | null;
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

const column = (key: SalesColumnKey, label: string) => ({ key, label }) as const;
export interface SalesColumnDef {
  key: SalesColumnKey;
  label: string;
}
/** Each track's columns in order, won last. Closed isn't one. */
export const TRACK_COLUMNS: Record<SalesTrack, readonly SalesColumnDef[]> = {
  host: [column("todo", "To contact"), column("contacted", "Contacted"), column("talking", "Talking"), column("agreed", "Event agreed"), column("listed", "Listed"), column("won", "Selling")],
  venue: [column("todo", "To contact"), column("contacted", "Contacted"), column("talking", "Talking"), column("visit", "Visit booked"), column("trial", "Trial event"), column("won", "Signed")],
  sponsor: [column("todo", "To contact"), column("contacted", "Contacted"), column("talking", "Talking"), column("proposal", "Proposal sent"), column("won", "Signed")],
  funding: [column("todo", "To contact"), column("contacted", "Contacted"), column("talking", "Talking"), column("applied", "Applied"), column("won", "Funded")],
};

export const columnOf = ({ stage, step }: Pick<SalesPerson, "stage" | "step">): SalesColumnKey => (stage === "talking" && step ? step : stage);

/** The stage and step a column stands for: what to send to move someone there. */
export function placeOf(key: SalesColumnKey): Pick<SalesPerson, "stage" | "step"> {
  return (SALES_STAGES as readonly string[]).includes(key) ? { stage: key as SalesStage, step: "" } : { stage: "talking", step: key as SalesStep };
}

/** How far along its track a column is; -1 when the track hasn't got it. */
export const columnIndex = (track: SalesTrack, key: SalesColumnKey) => TRACK_COLUMNS[track].findIndex((c) => c.key === key);

/** Where someone in `key` ends up on another track: the same column, or Talking when it hasn't got that step. */
export const columnOnTrack = (key: SalesColumnKey, track: SalesTrack): SalesColumnKey => (key === "closed" || columnIndex(track, key) >= 0 ? key : "talking");

export const columnLabel = (track: SalesTrack, key: SalesColumnKey) => TRACK_COLUMNS[track].find((c) => c.key === key)?.label ?? STAGE_LABELS[placeOf(key).stage];

/** What someone is worth to us, or null when we don't know. A host is worth the booking fees on the tickets they expect to sell; free ones have none. */
export function personValueCents(person: Pick<SalesPerson, "track" | "expectedTickets" | "ticketPriceCents" | "valueCents">): number | null {
  if (person.track !== "host") return person.valueCents;
  if (person.expectedTickets === null || person.ticketPriceCents === null) return null;
  return calculateBookingFeeCents(person.ticketPriceCents) * person.expectedTickets;
}

/** Where someone is around an event of their own: the week of it, the weeks before, just after, further off, or we don't know. */
export const EVENT_TIMINGS = ["on", "soon", "recent", "later", "none"] as const;
export type SalesEventTiming = (typeof EVENT_TIMINGS)[number];
export const EVENT_TIMING_LABELS: Record<SalesEventTiming, string> = {
  on: "Event this week",
  soon: "Event soon",
  recent: "Just had an event",
  later: "Event later",
  none: "No date known",
};
/** An event this many days off or fewer is this week's; up to EVENT_SOON_DAYS it's soon. */
export const EVENT_WEEK_DAYS = 6;
export const EVENT_SOON_DAYS = 21;
/** How long after an event they've just had one. */
export const EVENT_RECENT_DAYS = 14;

export interface SalesEventCycle {
  timing: SalesEventTiming;
  /** The event it goes by, YYYY-MM-DD; null when we know of none. */
  on: string | null;
  /** Days until it; 0 while it's on, and under 0 once it's been. */
  days: number | null;
  /** Whether that's what we were told, or their account on Sheltüh. */
  from: "record" | "account" | null;
  /** What it's called, when we were told. */
  name: string;
}

/**
 * Where someone is around their own event, from the day we were told and from
 * their account's published events, whichever is nearer. One coming up within
 * EVENT_SOON_DAYS counts before one they've just had. A closed account's
 * events don't count.
 */
export function eventCycle({ eventOn, eventName, account }: Pick<SalesCard, "eventOn" | "eventName" | "account">, today: string): SalesEventCycle {
  type Known = Pick<SalesEventCycle, "name"> & { on: string; days: number; from: "record" | "account" };
  const coming: Known[] = [];
  const been: Known[] = [];
  if (eventOn) (eventOn >= today ? coming : been).push({ on: eventOn, days: daysBetween(today, eventOn), from: "record", name: eventName });
  const theirs = account?.approved ? account : null;
  // One that's started and is still live is on today.
  if (theirs?.nextEventOn) coming.push({ on: theirs.nextEventOn, days: Math.max(0, daysBetween(today, theirs.nextEventOn)), from: "account", name: "" });
  if (theirs?.lastEventOn) been.push({ on: theirs.lastEventOn, days: Math.min(0, daysBetween(today, theirs.lastEventOn)), from: "account", name: "" });
  const [next] = coming.sort((a, b) => a.days - b.days);
  const [last] = been.sort((a, b) => b.days - a.days);
  if (next && next.days <= EVENT_SOON_DAYS) return { ...next, timing: next.days <= EVENT_WEEK_DAYS ? "on" : "soon" };
  if (last && -last.days <= EVENT_RECENT_DAYS) return { ...last, timing: "recent" };
  if (next) return { ...next, timing: "later" };
  return { timing: "none", on: null, days: null, from: null, name: "" };
}

/** Where someone comes in Today: an event coming up first, the soonest at the top, then one they've just had, the latest first, then everyone else. */
export function eventOrder(card: Pick<SalesCard, "eventOn" | "eventName" | "account">, today: string): number {
  const { timing, days } = eventCycle(card, today);
  if (days === null || timing === "later" || timing === "none") return 1000;
  return timing === "recent" ? 100 - days : days;
}

/** Days after the first message that the two follow-ups are due. */
export const FOLLOW_UP_DAYS = [4, 11] as const;
/** Days without anything before we check in with someone we're talking to. */
export const CHECK_IN_DAYS = 7;
/** Columns where things take longer. */
const SLOW_COLUMNS: Partial<Record<SalesColumnKey, number>> = { listed: 14, trial: 14, applied: 28 };
export const checkInDays = (key: SalesColumnKey) => SLOW_COLUMNS[key] ?? CHECK_IN_DAYS;
/** How long before a deadline it comes up. */
export const DEADLINE_DAYS = 7;

const OUTREACH: ReadonlySet<SalesLogKind> = new Set(["email", "call", "message", "meeting"]);
export const isOutreach = (kind: SalesLogKind) => OUTREACH.has(kind);

export type SalesAction = "write" | "add-email" | "reply" | "step" | "close";

/** Where a host's own account says they are, when that's ahead of their column. Never back, and never by itself. */
export function suggestedMove(card: SalesCard): SalesColumnKey | null {
  const { account, track } = card;
  if (track !== "host" || card.stage === "closed" || !account?.approved) return null;
  const to: SalesColumnKey | null = account.ticketsSold > 0 ? "won" : account.liveEvents > 0 ? "listed" : null;
  return to && columnIndex(track, to) > columnIndex(track, columnOf(card)) ? to : null;
}

/**
 * A reminder with these words is an email planned for that day: on it, the
 * step is to write it, with the email ready as for any other. Nothing is sent
 * by itself. Only for someone with an address, who isn't closed or marked do
 * not contact (`canScheduleEmail`).
 */
export const EMAIL_STEP = "Send email";
export const isScheduledEmail = (person: Pick<SalesPerson, "nextDate" | "nextStep" | "email">) => person.nextDate !== null && person.nextStep === EMAIL_STEP && person.email !== "";
export const canScheduleEmail = (person: Pick<SalesPerson, "email" | "stage" | "doNotContact">) => person.email !== "" && person.stage !== "closed" && !person.doNotContact;

export interface SalesTask {
  /** `write`: an email, first or not. `step`: open their record. `move`: to `to`, in one press. `close`: as "no_reply", in one press. */
  action: SalesAction | "move";
  /** The button's words. */
  what: string;
  why: string;
  /** Set for the two that are a day someone chose, and for one that's only there for their event. */
  about?: "reminder" | "deadline" | "event";
  /** YYYY-MM-DD. It shows from `from` and is late after `day`. */
  from: string;
  day: string;
  to?: SalesColumnKey;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/**
 * What to do next for someone and when, or null when there's nothing. The
 * first that applies: a reminder someone set (or an email planned for that
 * day, EMAIL_STEP), a reply, their account being
 * ahead of us, a deadline, a first email, two follow-ups and then stop, or
 * checking in. A reminder for after a deadline that's coming up doesn't hide
 * it. Someone closed only comes back on the day they said to ask. When none of
 * that is due, their own event is a step by itself (eventStep).
 */
export function stepFor(card: SalesCard, today: string): SalesTask | null {
  const task = ownStep(card, today);
  return (task && task.from <= today ? null : eventStep(card, today)) ?? task;
}

/**
 * Someone with an event in the next EVENT_SOON_DAYS, or one in the last
 * EVENT_RECENT_DAYS, is someone to talk to now, once: until we've been in
 * touch since it came that close, or since it was. Due today and never late.
 * Not while a reminder is set (someone chose that day), and never for anyone
 * won, closed or marked do not contact.
 */
function eventStep(card: SalesCard, today: string): SalesTask | null {
  if (card.doNotContact || card.stage === "closed" || card.stage === "won" || card.nextDate) return null;
  const { timing, on } = eventCycle(card, today);
  if (on === null || timing === "later" || timing === "none") return null;
  const coming = timing !== "recent";
  // One that's on, or ended today, has been close since before today.
  const since = [coming ? addDays(on, -EVENT_SOON_DAYS) : addDays(on, 1), today].sort()[0];
  const { lastTryAt } = card.activity;
  if (lastTryAt && salesDay(lastTryAt) >= since) return null;
  return {
    action: card.email ? "write" : "step",
    what: coming ? "Pitch now" : "Follow up",
    why: coming ? "Their event is coming up" : "They’ve just had an event",
    about: "event",
    from: since,
    day: today,
  };
}

function ownStep(card: SalesCard, today: string): SalesTask | null {
  const { activity } = card;
  const at = (day: string, action: SalesTask["action"], what: string, why: string): SalesTask => ({ action, what, why, from: day, day });
  // Someone we only call or message has no email to write.
  const write = card.email ? "write" : "step";

  if (card.doNotContact) return null;
  if (card.stage === "closed") {
    if (card.closeReason !== "not_now" || !card.askAgainOn) return null;
    return at(card.askAgainOn, write, card.email ? "Write email" : "Open", "You said to ask again now");
  }
  const deadline = card.track === "funding" && columnOf(card) !== "applied" && card.stage !== "won" ? card.deadline : null;
  const deadlineFrom = deadline && addDays(deadline, -DEADLINE_DAYS);
  const deadlineFirst = deadline && deadlineFrom && deadlineFrom <= today && deadline >= today && card.nextDate && card.nextDate > deadline;
  if (card.nextDate && !deadlineFirst) {
    const email = isScheduledEmail(card);
    return { ...at(card.nextDate, email ? "write" : "step", email ? EMAIL_STEP : "Open", card.nextStep || "Reminder"), about: "reminder" };
  }
  if (card.stage === "won") return null;
  if (activity.latest?.kind === "reply") return at(salesDay(activity.latest.at), "reply", "Reply", activity.latest.note || "They wrote back");

  const to = suggestedMove(card);
  if (to) {
    return { ...at(today, "move", `Move to ${columnLabel(card.track, to)}`, to === "won" ? "They’ve sold their first ticket" : "Their event is live"), to };
  }
  if (deadline && deadlineFrom && deadlineFrom <= today) {
    return { ...at(deadline, "step", "Open", deadline < today ? "Deadline passed" : "Deadline coming up"), about: "deadline", from: deadlineFrom };
  }

  if (!activity.contactedAt || !activity.lastTryAt) {
    // Only waiting its turn, so never late.
    const why = card.stage === "todo" ? "Not contacted yet" : "Nothing logged yet";
    const first = card.email ? at(today, "write", "Write email", why) : at(today, "add-email", "Add email", "No email address yet");
    return { ...first, from: salesDay(card.createdAt) };
  }
  const [first, last] = [salesDay(activity.contactedAt), salesDay(activity.lastTryAt)];
  if (card.stage === "talking" || activity.replied) {
    // Moving them on is something happening too.
    const since = activity.stageAt && salesDay(activity.stageAt) > last ? salesDay(activity.stageAt) : last;
    const days = checkInDays(columnOf(card));
    return at(addDays(since, days), write, "Check in", `Quiet ${Math.max(days, daysBetween(since, today))} days`);
  }
  if (activity.tries === 1) return at(addDays(first, FOLLOW_UP_DAYS[0]), write, "Follow up", "No reply yet");
  if (activity.tries === 2) {
    const day = [addDays(first, FOLLOW_UP_DAYS[1]), addDays(last, 3)].sort()[1];
    return at(day, write, "Last follow-up", "No reply to two tries");
  }
  return at(addDays(last, CHECK_IN_DAYS), "close", "Mark as closed", `No reply to ${activity.tries} tries. Time to stop`);
}

export interface SalesTodo {
  person: SalesCard;
  task: SalesTask;
}

/** Someone we've never contacted: they wait their turn, and nothing about them is late. A first email planned for a day isn't waiting its turn. */
const isNew = ({ person, task }: SalesTodo) =>
  !person.activity.contactedAt && person.stage !== "closed" && task.about !== "reminder" && (task.action === "write" || task.action === "add-email");
/** Whether a card gets the two dots: something is due, other than a first email. */
export const needsYou = (todo: SalesTodo, today: string) => todo.task.from <= today && !isNew(todo);

const byTitle = (a: SalesTodo, b: SalesTodo) => personTitle(a.person).localeCompare(personTitle(b.person));
/** Replies, oldest first, then the longest overdue. */
const byUrgency = (a: SalesTodo, b: SalesTodo) =>
  Number(b.task.action === "reply") - Number(a.task.action === "reply") || a.task.day.localeCompare(b.task.day) || byTitle(a, b);
const isReply = ({ task }: SalesTodo) => Number(task.action === "reply");

/** Everyone, one admin's people (their id), or nobody's. */
export type SalesWhose = "all" | "none" | (string & {});
/** Someone whose owner isn't an admin any more has no owner. */
export const isWhose = (person: Pick<SalesPerson, "ownerId">, whose: SalesWhose, admins: readonly Pick<SalesAdmin, "id">[]) =>
  whose === "all" || (whose === "none" ? !admins.some(({ id }) => id === person.ownerId) : person.ownerId === whose);

/** People first contacted on `today`, a track: what a day's target counts. */
export function newToday(people: readonly SalesCard[], today: string): SalesTargets {
  const counts: SalesTargets = { host: 0, venue: 0, sponsor: 0, funding: 0 };
  for (const { track, activity } of people) if (activity.contactedAt && salesDay(activity.contactedAt) === today) counts[track] += 1;
  return counts;
}

export interface SalesQueue {
  /** Replies, then everything else that's due: anyone with an event coming up or just been first (eventOrder), then the longest overdue. */
  due: SalesTodo[];
  /** People to contact for the first time: the same ones first, then tracks still under today's target. */
  fresh: SalesTodo[];
  /** The soonest thing that isn't due yet. */
  next: SalesTodo | null;
}

/** Today's one queue across the tracks. The targets are the whole team's, whoever's people it shows. */
export function todayQueue({ people, targets, admins }: Pick<SalesCrm, "people" | "targets" | "admins">, today: string, whose: SalesWhose = "all"): SalesQueue {
  const counts = newToday(people, today);
  const met = ({ person }: SalesTodo) => Number(counts[person.track] >= targets[person.track]);
  const queue: SalesQueue = { due: [], fresh: [], next: null };
  const order = new Map<string, number>();
  const byEvent = (a: SalesTodo, b: SalesTodo) => (order.get(a.person.id) ?? 0) - (order.get(b.person.id) ?? 0);
  for (const person of people) {
    const task = isWhose(person, whose, admins) ? stepFor(person, today) : null;
    if (!task) continue;
    const todo = { person, task };
    order.set(person.id, eventOrder(person, today));
    if (isNew(todo)) queue.fresh.push(todo);
    else if (task.from <= today) queue.due.push(todo);
    else if (!queue.next || task.from < queue.next.task.from) queue.next = todo;
  }
  queue.due.sort((a, b) => isReply(b) - isReply(a) || (isReply(a) ? 0 : byEvent(a, b)) || byUrgency(a, b));
  queue.fresh.sort((a, b) => byEvent(a, b) || met(a) - met(b) || a.person.createdAt.localeCompare(b.person.createdAt) || byTitle(a, b));
  return queue;
}

export interface SalesBoardCard {
  person: SalesCard;
  task: SalesTask | null;
  needsYou: boolean;
}

export interface SalesBoardColumn extends SalesColumnDef {
  /** Needs-you first, then the soonest next step, then by name. Won: the latest first. Do not contact last. */
  cards: SalesBoardCard[];
  /** Of everyone whose value we know; null when that's nobody. */
  valueCents: number | null;
}

/** One track's board. `closed` people aren't in a column. */
export function boardColumns(people: readonly SalesCard[], track: SalesTrack, today: string): { columns: SalesBoardColumn[]; closed: number } {
  const cards = new Map<SalesColumnKey, SalesBoardCard[]>();
  for (const person of people) {
    if (person.track !== track) continue;
    const task = stepFor(person, today);
    const card = { person, task, needsYou: task !== null && needsYou({ person, task }, today) };
    const key = columnOf(person);
    cards.set(key, [...(cards.get(key) ?? []), card]);
  }
  const order = (a: SalesBoardCard, b: SalesBoardCard): number => {
    const last = Number(a.person.doNotContact) - Number(b.person.doNotContact) || Number(b.needsYou) - Number(a.needsYou);
    if (last) return last;
    if (a.task && b.task) return a.needsYou ? byUrgency(a as SalesTodo, b as SalesTodo) : a.task.from.localeCompare(b.task.from) || byTitle(a as SalesTodo, b as SalesTodo);
    return Number(b.task !== null) - Number(a.task !== null) || personTitle(a.person).localeCompare(personTitle(b.person));
  };
  const newestWin = (a: SalesBoardCard, b: SalesBoardCard) =>
    Number(a.person.doNotContact) - Number(b.person.doNotContact) || (b.person.activity.stageAt ?? "").localeCompare(a.person.activity.stageAt ?? "") || order(a, b);
  return {
    columns: TRACK_COLUMNS[track].map((def) => {
      const inColumn = (cards.get(def.key) ?? []).sort(def.key === "won" ? newestWin : order);
      return { ...def, cards: inColumn, valueCents: totalValue(inColumn.map((card) => card.person)).cents };
    }),
    closed: cards.get("closed")?.length ?? 0,
  };
}

/** The total of the values we know, and how many people we don't know it for. */
export function totalValue(people: readonly SalesCard[]): { cents: number | null; unknown: number } {
  const known = people.map(personValueCents).filter((value) => value !== null);
  return { cents: known.length > 0 ? known.reduce((sum, value) => sum + value, 0) : null, unknown: people.length - known.length };
}

/** Fewer people than this and a percentage says nothing. */
export const MIN_SHARE_OF = 20;
/** `count` of `total` as a whole percentage, or null when there are too few to say. */
export const shareOf = (count: number, total: number): number | null => (total < MIN_SHARE_OF ? null : Math.round((100 * count) / total));

function weekdaysInMonth(day: string): number {
  let count = 0;
  for (let d = `${day.slice(0, 7)}-01`; d.startsWith(day.slice(0, 7)); d = addDays(d, 1)) {
    if (new Date(`${d}T00:00:00Z`).getUTCDay() % 6 !== 0) count += 1;
  }
  return count;
}

export interface SalesTrackNumbers {
  /** People first contacted, against the daily target times the weekdays. A target of 0 is none set. */
  week: { count: number; target: number };
  month: { count: number; target: number };
  /** Everyone who isn't won or closed, and everyone won. */
  open: { cents: number | null; unknown: number };
  won: { cents: number | null; unknown: number };
  /** Of everyone who got to `from`, how many went on past it. Closed isn't further. */
  stages: { from: SalesColumnDef; to: SalesColumnDef; count: number; total: number }[];
  /** Of everyone we've contacted, how many are won now. Sources with nobody are left out. */
  sources: { source: SalesSource; count: number; total: number }[];
}

/** The Numbers view, a track. Counts everyone from their column, moves and log; the whole team's. */
export function salesNumbers({ people, targets }: Pick<SalesCrm, "people" | "targets">, today: string): Record<SalesTrack, SalesTrackNumbers> {
  const monday = weekStart(today);
  const weekdays = weekdaysInMonth(today);
  const numbers = (track: SalesTrack): SalesTrackNumbers => {
    const theirs = people.filter((person) => person.track === track);
    const days = theirs.flatMap(({ activity }) => (activity.contactedAt ? [salesDay(activity.contactedAt)] : []));
    const reached = theirs.map((person) => columnIndex(track, person.activity.reached));
    const contacted = theirs.filter((_, i) => reached[i] > 0);
    const columns = TRACK_COLUMNS[track];
    return {
      week: { count: days.filter((day) => day >= monday && day <= today).length, target: targets[track] * 5 },
      month: { count: days.filter((day) => day.slice(0, 7) === today.slice(0, 7) && day <= today).length, target: targets[track] * weekdays },
      open: totalValue(theirs.filter(({ stage }) => stage !== "won" && stage !== "closed")),
      won: totalValue(theirs.filter(({ stage }) => stage === "won")),
      stages: columns.slice(0, -1).map((from, i) => ({
        from,
        to: columns[i + 1],
        count: reached.filter((index) => index > i).length,
        total: reached.filter((index) => index >= i).length,
      })),
      sources: [...SALES_SOURCES.slice(1), SALES_SOURCES[0]].flatMap((source) => {
        const from = contacted.filter((person) => person.source === source);
        return from.length > 0 ? [{ source, count: from.filter(({ stage }) => stage === "won").length, total: from.length }] : [];
      }),
    };
  };
  return { host: numbers("host"), venue: numbers("venue"), sponsor: numbers("sponsor"), funding: numbers("funding") };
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
