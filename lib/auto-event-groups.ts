import { bareSuburb, STATE_NAMES } from "./place";
import { stripDirectionControls } from "./text-direction";
import type { StateCode } from "./time-zones";

/**
 * Which events are dates of the same event, worked out from what they already say (docs/architecture.md, "Dates of
 * the same event"): the same organiser, and the same title once case, spaces and trailing punctuation are ignored, or
 * once a place at the end that really is that event's own is left off ("Fashion Thrift Society Perth" in WA and
 * "Fashion Thrift Society Canberra" in the ACT). Exact matches only, never "similar" ones: "Night 1" and "Night 2"
 * are two events. Pure; the server applies it (lib/server/event-groups.ts).
 */

export interface GroupableEvent {
  organiserId: string;
  title: string;
  suburb: string;
  state: StateCode;
}

export interface AutoGroup<T> {
  /** The group's name for matching, the same whichever of its dates it's read from. Unique per organiser. */
  key: string;
  members: T[];
}

/** Each state's capital: what a touring event's title names, whichever suburb the venue is in. */
const CAPITALS: Readonly<Partial<Record<StateCode, string>>> = {
  NSW: "Sydney",
  VIC: "Melbourne",
  QLD: "Brisbane",
  SA: "Adelaide",
  WA: "Perth",
  TAS: "Hobart",
  NT: "Darwin",
  ACT: "Canberra",
};

/**
 * A title left ending in one of these wasn't a name with a place after it: "Taste of Sydney", "Live at Perth", or part
 * of a longer place name ("North Melbourne", "Greater Sydney").
 */
const NOT_AN_END = new Set(
  "a an the of at to from for and with by vs x & + north south east west northern southern eastern western central inner outer upper lower greater new old port mount mt st lake".split(" "),
);

const TRAILING_PUNCTUATION = /[\s.,!?;:…·•|–—-]+$/u;

const fold = (text: string) => text.toLowerCase();
const tidy = (title: string) => stripDirectionControls(title).normalize("NFC").replace(/\s+/g, " ").trim();
/** Without trailing punctuation, unless that's all there is ("???"). */
const trimEnd = (text: string) => text.replace(TRAILING_PUNCTUATION, "") || text;

/** How titles are compared: case, runs of spaces and trailing punctuation don't count. Everything else does. */
export function titleKey(title: string): string {
  return fold(trimEnd(tidy(title)));
}

/** `text` without `place` at its end, or null: a whole word, after a space or a separator, in brackets or not. */
function withoutEnd(text: string, place: string, exactCase: boolean): string | null {
  if (!place) return null;
  const bracketed = /[)\]]$/.test(text);
  const inner = bracketed ? text.slice(0, -1).trimEnd() : text;
  const end = inner.slice(-place.length);
  if (exactCase ? end !== place : fold(end) !== fold(place)) return null;
  const before = inner.slice(0, -place.length);
  if (bracketed ? !/[([]\s*$/.test(before) : !/[\s,:|/–—]$/u.test(before)) return null;
  const base = before.replace(/[\s.,!?;:…·•|/–—([-]+$/u, "");
  return base || null;
}

/**
 * The title without its own place at the end ("Fashion Thrift Society"), as written, or null when it doesn't end with
 * one. Its own place: the event's suburb, its state's capital, or its state by name or by its code in capitals. A
 * place that isn't the event's own stays: "Fest Perth" held in Melbourne is only ever called that.
 */
export function titleWithoutPlace({ title, suburb, state }: Omit<GroupableEvent, "organiserId">): string | null {
  const whole = trimEnd(tidy(title));
  const names = [bareSuburb(tidy(suburb), state), state === "OT" ? "" : STATE_NAMES[state], CAPITALS[state] ?? ""].sort(
    (a, b) => b.length - a.length,
  );
  // "THE FINAL ACT" is no place: a code only counts when the capitals say so.
  const code = state === "OT" || whole === whole.toUpperCase() ? "" : state;
  const strip = (text: string): string | null => {
    for (const name of names) {
      const base = withoutEnd(text, name, false);
      if (base) return base;
    }
    return null;
  };
  // "Perth WA" is one place, so the code goes first; "PERTH WA" too, as the city before it settles what it is.
  const beforeCode = state === "OT" ? null : withoutEnd(whole, state, true);
  const base = (beforeCode && strip(beforeCode)) ?? strip(whole) ?? (code ? beforeCode : null);
  if (!base) return null;
  const words = base.split(" ");
  // "Kendrick Lamar live in Sydney": the "in" goes with the place. Not "Made in Sydney", which one word is left of.
  if (fold(words[words.length - 1]) === "in") {
    words.pop();
    if (words.length < 2) return null;
  }
  return NOT_AN_END.has(fold(words[words.length - 1])) ? null : trimEnd(words.join(" "));
}

/** The groups of two or more among `events`, each organiser's apart, members in the order given. */
export function autoGroups<T extends GroupableEvent>(events: readonly T[]): AutoGroup<T>[] {
  const byOrganiser = new Map<string, T[]>();
  for (const event of events) {
    const own = byOrganiser.get(event.organiserId);
    if (own) own.push(event);
    else byOrganiser.set(event.organiserId, [event]);
  }
  return [...byOrganiser.values()].flatMap((own) => (own.length < 2 ? [] : groupsOfOne(own)));
}

/** One organiser's groups. */
function groupsOfOne<T extends GroupableEvent>(events: readonly T[]): AutoGroup<T>[] {
  // Titles joined to what they are without their place, so "Fest", "Fest Perth" (twice, say) and "Fest Sydney" meet.
  const parent = new Map<string, string>();
  const root = (key: string): string => {
    let at = key;
    for (let up = parent.get(at); up !== undefined && up !== at; up = parent.get(at)) at = up;
    return at;
  };
  for (const event of events) {
    const key = root(titleKey(event.title));
    const base = titleWithoutPlace(event);
    const other = base === null ? key : root(titleKey(base));
    // The shorter name leads, so the key doesn't depend on the order of the events.
    const [lead, rest] = other.length < key.length || (other.length === key.length && other < key) ? [other, key] : [key, other];
    parent.set(lead, lead);
    parent.set(rest, lead);
  }
  const groups = new Map<string, T[]>();
  for (const event of events) {
    const key = root(titleKey(event.title));
    const members = groups.get(key);
    if (members) members.push(event);
    else groups.set(key, [event]);
  }
  return [...groups].filter(([, members]) => members.length > 1).map(([key, members]) => ({ key, members }));
}

/** A name left ending in one of these is half a sentence: "This Is", "Hello", "Let's Go". */
const DANGLING = new Set(
  "is are was were am be it's that's here's let's go goes hello hi hey goodbye bye meet meets visit visits discover explore experience see do does this these those my our your their its only just about around across through near inside outside into onto over under".split(" "),
);
/** "We Love", "I ❤": the pronoun's verb has lost what it was about. */
const PRONOUNS = new Set("i we you they".split(" "));

function readsUnfinished(name: string): boolean {
  const words = fold(name).replaceAll("’", "'").split(" ");
  const last = words[words.length - 1];
  return DANGLING.has(last) || PRONOUNS.has(last) || PRONOUNS.has(words[words.length - 2]);
}

/**
 * What to call the group on one card, when its dates' titles differ ("Fashion Thrift Society"): the first title that
 * ends in its own place, without it, so a date listed in the wrong place can't name the group after itself. Undefined
 * when the titles are all the same, or when what's left isn't a name ("We Love Perth"): the card then shows its own
 * date's full title.
 */
export function sharedTitle(members: readonly GroupableEvent[]): string | undefined {
  if (new Set(members.map((event) => titleKey(event.title))).size < 2) return undefined;
  for (const event of members) {
    const name = titleWithoutPlace(event);
    if (name !== null) return readsUnfinished(name) ? undefined : name;
  }
  return undefined;
}
