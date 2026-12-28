import {
  columnLabel,
  columnOf,
  EVENT_TIMING_LABELS,
  EVENT_TIMINGS,
  eventCycle,
  isWhose,
  needsYou,
  personTitle,
  personValueCents,
  SALES_SOURCES,
  SOURCE_LABELS,
  STAGE_LABELS,
  stepFor,
  TRACK_COLUMNS,
  type SalesAdmin,
  type SalesCard,
  type SalesColumnKey,
  type SalesEventTiming,
  type SalesSource,
  type SalesTask,
  type SalesTrack,
  type SalesWhose,
} from "@/lib/sales";

/** The List's filters and order (docs/design/sales-crm.md §6), kept in the address. */

export const LIST_SORTS = ["next", "name", "last", "owner", "value"] as const;
export type ListSort = (typeof LIST_SORTS)[number];

export interface ListFilters {
  track: SalesTrack | "all";
  /** A column of the track, or with every track, one they all have: "talking" is then anywhere in progress. */
  stage: SalesColumnKey | "any";
  /** "unset": nobody said how we found them. */
  source: Exclude<SalesSource, ""> | "unset" | "any";
  /** Where they are around their own event (lib/sales.ts, eventCycle). */
  event: SalesEventTiming | "any";
  sort: ListSort;
  descending: boolean;
  q: string;
}

/** The stages a track can be filtered by. */
export function stageOptions(track: SalesTrack | "all"): { value: SalesColumnKey; label: string }[] {
  const closed = { value: "closed", label: STAGE_LABELS.closed } as const;
  if (track !== "all") return [...TRACK_COLUMNS[track].map(({ key, label }) => ({ value: key, label })), closed];
  return [
    { value: "todo", label: STAGE_LABELS.todo },
    { value: "contacted", label: STAGE_LABELS.contacted },
    { value: "talking", label: "In progress" },
    { value: "won", label: STAGE_LABELS.won },
    closed,
  ];
}

export const SOURCE_OPTIONS: { value: Exclude<ListFilters["source"], "any">; label: string }[] = [
  ...SALES_SOURCES.flatMap((source) => (source ? [{ value: source, label: SOURCE_LABELS[source] }] : [])),
  { value: "unset", label: SOURCE_LABELS[""] },
];

export const EVENT_OPTIONS: { value: SalesEventTiming; label: string }[] = EVENT_TIMINGS.map((value) => ({ value, label: EVENT_TIMING_LABELS[value] }));

/** The filters in an address. Anything it doesn't know falls back to the default. */
export function listFilters(params: Pick<URLSearchParams, "get">, track: SalesTrack | "all"): ListFilters {
  const [, down, by] = /^(-?)(.*)$/.exec(params.get("sort") ?? "") ?? [];
  const sort = LIST_SORTS.find((value) => value === by) ?? "next";
  return {
    track,
    stage: stageOptions(track).find(({ value }) => value === params.get("stage"))?.value ?? "any",
    source: SOURCE_OPTIONS.find(({ value }) => value === params.get("source"))?.value ?? "any",
    event: EVENT_TIMINGS.find((value) => value === params.get("event")) ?? "any",
    sort,
    descending: sort === by && down === "-",
    q: params.get("q") ?? "",
  };
}

/** The same as an address's params; defaults are left out. */
export function listParams({ track, stage, source, event, sort, descending, q }: ListFilters): Record<string, string | undefined> {
  const order = `${descending ? "-" : ""}${sort}`;
  return {
    track: track === "all" ? undefined : track,
    stage: stage === "any" ? undefined : stage,
    source: source === "any" ? undefined : source,
    event: event === "any" ? undefined : event,
    sort: order === "next" ? undefined : order,
    q: q.trim() || undefined,
  };
}

export interface ListRow {
  person: SalesCard;
  task: SalesTask | null;
}

const matches = (person: SalesCard, { track, stage, source, event, q }: ListFilters, whose: SalesWhose, admins: readonly SalesAdmin[], today: string) => {
  const words = q.trim().toLowerCase();
  return (
    (track === "all" || person.track === track) &&
    (stage === "any" || (track === "all" ? person.stage === stage : columnOf(person) === stage)) &&
    (source === "any" || (source === "unset" ? person.source === "" : person.source === source)) &&
    (event === "any" || eventCycle(person, today).timing === event) &&
    isWhose(person, whose, admins) &&
    (!words || [person.name, person.org, person.email, person.link, person.notes, person.phone, person.eventName].some((text) => text.toLowerCase().includes(words)))
  );
};

/** What to sort by; null goes last, whichever way it's sorted. */
function sortKey({ person, task }: ListRow, sort: ListSort, today: string, names: ReadonlyMap<string, string>): string | number | null {
  switch (sort) {
    case "name":
      return personTitle(person).toLowerCase();
    case "last":
      return person.activity.latest ? Date.parse(person.activity.latest.at) : null;
    case "owner":
      return person.ownerId ? (names.get(person.ownerId)?.toLowerCase() ?? null) : null;
    case "value":
      return personValueCents(person);
    case "next":
      // Among what's for today, whatever needs you is ahead of a first email.
      return task && (person.stage !== "closed" || task.from <= today) ? `${task.day} ${needsYou({ person, task }, today) ? 0 : 1}` : null;
  }
}

/** Everyone the filters leave, in order. People with nothing to sort by come after, then anyone closed. */
export function listRows(people: readonly SalesCard[], filters: ListFilters, whose: SalesWhose, admins: readonly SalesAdmin[], today: string, names: ReadonlyMap<string, string>): ListRow[] {
  const direction = filters.descending ? -1 : 1;
  return people
    .filter((person) => matches(person, filters, whose, admins, today))
    .map((person) => ({ person, task: stepFor(person, today) }))
    .map((row) => ({ row, key: sortKey(row, filters.sort, today, names), title: personTitle(row.person) }))
    .sort((a, b) => {
      if (a.key === null || b.key === null) {
        return Number(a.key === null) - Number(b.key === null) || Number(a.row.person.stage === "closed") - Number(b.row.person.stage === "closed") || a.title.localeCompare(b.title);
      }
      const order = typeof a.key === "number" && typeof b.key === "number" ? a.key - b.key : String(a.key).localeCompare(String(b.key));
      return order * direction || a.title.localeCompare(b.title);
    })
    .map(({ row }) => row);
}

/** Where someone is up to, in their track's words. */
export const stageLabel = (person: SalesCard) => columnLabel(person.track, columnOf(person));

/** The stage, or any when the track hasn't got it. */
export const stageOnTrack = (stage: ListFilters["stage"], track: SalesTrack | "all"): ListFilters["stage"] =>
  stageOptions(track).some(({ value }) => value === stage) ? stage : "any";
