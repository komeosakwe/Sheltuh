"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertIcon, ChevronDownIcon } from "@/components/dashboard/ui/icons";
import FilterDropdown from "@/components/ui/FilterDropdown";
import Sheet from "@/components/ui/Sheet";
import { useIsDesktop } from "@/components/ui/useIsDesktop";
import { personTitle, personValueCents, salesDay, SALES_TRACKS, TRACK_LABELS, type SalesCard } from "@/lib/sales";
import { SortIcon } from "../admin-icons";
import { adminButtonClass, AdminEmpty, adminTextButtonClass, T } from "../admin-ui";
import SalesField from "./SalesField";
import SalesSearch from "./SalesSearch";
import SalesSelect from "./SalesSelect";
import { EVENT_OPTIONS, listRows, SOURCE_OPTIONS, stageLabel, stageOnTrack, stageOptions, type ListFilters, type ListRow, type ListSort } from "./sales-list";
import { EventTag, NeedsYou, None, WhoseFilter, whoseOptions, type WhoseProps } from "./sales-parts";
import { contactName, datedText, nextText, peopleText, shortDollars } from "./sales-text";

/** Rows shown before "Show 50 more". */
const SHOWN = 50;
/** How long after typing the count is read out. */
const SETTLED_MS = 500;

interface Props extends WhoseProps {
  people: readonly SalesCard[];
  today: string;
  filters: ListFilters;
  onFilters: (filters: ListFilters) => void;
  onOpen: (id: string) => void;
  /** The filters' sheet, on a phone. */
  sheet: boolean;
  onSheet: () => void;
  onSheetClose: () => void;
}

/** Everyone, closed people included, and the only place with search (docs/design/sales-crm.md §6). */
export default function SalesList({ people, today, filters, onFilters, onOpen, sheet, onSheet, onSheetClose, ...whoseProps }: Props) {
  const { whose, onWhose, names } = whoseProps;
  const desktop = useIsDesktop();
  const rows = listRows(people, filters, whose, whoseProps.admins, today, names);
  const filtered = filters.track !== "all" || filters.stage !== "any" || filters.source !== "any" || filters.event !== "any" || whose !== "all" || filters.q.trim() !== "";
  const heading = filtered ? `${rows.length.toLocaleString("en-AU")} of ${peopleText(people.length)}` : peopleText(people.length);
  const said = useSettled(heading);

  // Another filter or order starts again from the first 50.
  const view = JSON.stringify([filters, whose]);
  const [more, setMore] = useState({ view, count: SHOWN });
  const count = more.view === view ? more.count : SHOWN;
  const listRef = useRef<HTMLDivElement>(null);
  const showMore = () => {
    setMore({ view, count: count + SHOWN });
    requestAnimationFrame(() => listRef.current?.querySelectorAll<HTMLElement>("[data-sales-person]")[count]?.focus());
  };

  const set = (changes: Partial<ListFilters>) => {
    const next = { ...filters, ...changes };
    onFilters({ ...next, stage: stageOnTrack(next.stage, next.track) });
  };
  const clear = () => {
    onWhose("all");
    onFilters({ ...filters, track: "all", stage: "any", source: "any", event: "any", q: "" });
  };
  const fields = { filters, set, ...whoseProps };
  const chosen = [filters.track !== "all", filters.stage !== "any", filters.source !== "any", filters.event !== "any", whose !== "all"].filter(Boolean).length;
  const shown = rows.slice(0, count);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-2 lg:flex-row lg:flex-wrap lg:items-center">
        {/* As tall as the dropdowns beside it, or the button under it. */}
        <div className="min-w-0 lg:min-w-64 lg:flex-1 [&_input]:h-12 [&_input]:py-0">
          <SalesSearch
            formLabel="Search sales"
            inputId="sales-search"
            label="Find a person or business"
            value={filters.q}
            onChange={(q) => set({ q })}
            onSubmit={(event) => event.preventDefault()}
            maxLength={100}
          />
        </div>
        {desktop ? (
          <Dropdowns {...fields} />
        ) : (
          <button type="button" className={adminButtonClass("outline")} onClick={onSheet}>
            {`Filter and sort${chosen > 0 ? ` · ${chosen}` : ""}`}
          </button>
        )}
      </div>

      <div className="flex flex-col">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
          <h2 id="sales-count" tabIndex={-1} className={`outline-offset-2 ${T.h4}`}>
            {heading}
          </h2>
          {filtered && rows.length > 0 && (
            <button type="button" className={`${adminTextButtonClass} -mr-1`} onClick={clear}>
              Clear filters
            </button>
          )}
        </div>
        <p role="status" className="sr-only">
          {said}
        </p>

        {rows.length === 0 ? (
          <div className="mt-2">
            <AdminEmpty
              title="Nobody found"
              action={
                <button type="button" className={adminButtonClass("outline")} onClick={clear}>
                  Clear filters
                </button>
              }
            >
              Check the spelling or clear the filters.
            </AdminEmpty>
          </div>
        ) : (
          <div ref={listRef} className="flex min-w-0 flex-col items-start">
            {desktop ? (
              <Table rows={shown} today={today} filters={filters} set={set} names={names} onOpen={onOpen} />
            ) : (
              <ul className="w-full border-t border-foreground">
                {shown.map((row) => (
                  <PhoneRow key={row.person.id} row={row} today={today} onOpen={onOpen} />
                ))}
              </ul>
            )}
            {rows.length > count && (
              <button type="button" className={`${adminTextButtonClass} mt-2 -ml-1`} onClick={showMore}>
                {`Show ${Math.min(SHOWN, rows.length - count)} more`}
              </button>
            )}
          </div>
        )}
      </div>

      <Sheet open={sheet} onClose={onSheetClose} title="Filter and sort" subtitle={<span role="status">{peopleText(rows.length)}</span>}>
        <SheetFields {...fields} />
      </Sheet>
    </div>
  );
}

/** `text` once it has stopped changing, so a count isn't read out at every letter. Nothing until it first changes. */
function useSettled(text: string): string {
  const [said, setSaid] = useState("");
  const first = useRef(text);
  useEffect(() => {
    if (first.current === text && !said) return;
    const timer = setTimeout(() => setSaid(text), SETTLED_MS);
    return () => clearTimeout(timer);
  }, [text, said]);
  return said;
}

type FieldsProps = { filters: ListFilters; set: (changes: Partial<ListFilters>) => void } & WhoseProps;

const options = (any: string, values: readonly { value: string; label: string }[], anyValue: string) =>
  [{ value: anyValue, label: any }, ...values].map(({ value, label }) => (
    <option key={value} value={value}>
      {label}
    </option>
  ));
const TRACK_OPTIONS = SALES_TRACKS.map((value) => ({ value, label: TRACK_LABELS[value] }));

function Dropdowns({ filters, set, ...whose }: FieldsProps) {
  return (
    <div className="flex flex-wrap gap-2">
      <FilterDropdown label="Track" active={filters.track !== "all"} value={filters.track} onChange={(e) => set({ track: e.target.value as ListFilters["track"] })}>
        {options("All tracks", TRACK_OPTIONS, "all")}
      </FilterDropdown>
      <FilterDropdown label="Stage" active={filters.stage !== "any"} value={filters.stage} onChange={(e) => set({ stage: e.target.value as ListFilters["stage"] })}>
        {options("Any stage", stageOptions(filters.track), "any")}
      </FilterDropdown>
      <WhoseFilter {...whose} />
      <FilterDropdown label="Source" active={filters.source !== "any"} value={filters.source} onChange={(e) => set({ source: e.target.value as ListFilters["source"] })}>
        {options("Any source", SOURCE_OPTIONS, "any")}
      </FilterDropdown>
      <FilterDropdown label="Event" active={filters.event !== "any"} value={filters.event} onChange={(e) => set({ event: e.target.value as ListFilters["event"] })}>
        {options("Any event timing", EVENT_OPTIONS, "any")}
      </FilterDropdown>
    </div>
  );
}

const SORT_OPTIONS = [
  { value: "next", label: "Next thing to do" },
  { value: "-next", label: "Next thing to do, latest first" },
  { value: "name", label: "Name, A to Z" },
  { value: "-name", label: "Name, Z to A" },
  { value: "-last", label: "Last contact, newest first" },
  { value: "last", label: "Last contact, oldest first" },
  { value: "owner", label: "Owner, A to Z" },
  { value: "-owner", label: "Owner, Z to A" },
  { value: "-value", label: "Value, highest first" },
  { value: "value", label: "Value, lowest first" },
];

function SheetFields({ filters, set, whose, onWhose, admins, me, names }: FieldsProps) {
  const field = (id: string, label: string, value: string, onChange: (value: string) => void, children: ReactNode) => (
    <SalesField id={id} label={label}>
      <SalesSelect id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </SalesSelect>
    </SalesField>
  );
  return (
    <div className="flex flex-col gap-4">
      {field("sales-f-track", "Track", filters.track, (track) => set({ track: track as ListFilters["track"] }), options("All tracks", TRACK_OPTIONS, "all"))}
      {field("sales-f-stage", "Stage", filters.stage, (stage) => set({ stage: stage as ListFilters["stage"] }), options("Any stage", stageOptions(filters.track), "any"))}
      {field(
        "sales-f-whose",
        "Whose",
        whose,
        onWhose,
        whoseOptions(admins, me, names).map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        )),
      )}
      {field("sales-f-source", "Source", filters.source, (source) => set({ source: source as ListFilters["source"] }), options("Any source", SOURCE_OPTIONS, "any"))}
      {field("sales-f-event", "Event", filters.event, (event) => set({ event: event as ListFilters["event"] }), options("Any event timing", EVENT_OPTIONS, "any"))}
      {field(
        "sales-f-sort",
        "Sort by",
        `${filters.descending ? "-" : ""}${filters.sort}`,
        (sort) => set({ sort: sort.replace("-", "") as ListSort, descending: sort.startsWith("-") }),
        SORT_OPTIONS.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        )),
      )}
    </div>
  );
}

/** What's next for someone, or why there's nothing. */
function Next({ row: { person, task }, today }: { row: ListRow; today: string }) {
  const next = nextText(person, task, today);
  if (!next) return <None />;
  if (person.doNotContact) {
    return (
      <span className="inline-flex items-center gap-1 text-danger">
        <AlertIcon className="size-4" />
        {next.text}
      </span>
    );
  }
  const words = (
    <>
      {next.text}
      {next.when && (
        <>
          {" "}
          <span className={T.monoS}>{next.when}</span>
        </>
      )}
    </>
  );
  if (next.needsYou) return <NeedsYou>{words}</NeedsYou>;
  return <span className={`break-words ${person.stage === "closed" ? "text-muted" : ""}`}>{words}</span>;
}

/** Columns, widest first in the order they're read. `sort`: the button in its heading; newest and highest first to begin with. */
const COLUMNS: { label: string; className: string; sort?: ListSort; down?: boolean }[] = [
  { label: "Name", className: "", sort: "name" },
  { label: "Track", className: "w-24" },
  { label: "Stage", className: "w-32" },
  { label: "Next", className: "w-58", sort: "next" },
  { label: "Last contact", className: "w-32 max-xl:hidden", sort: "last", down: true },
  { label: "Owner", className: "w-24 max-xl:hidden", sort: "owner" },
  { label: "Value", className: "w-24 text-right", sort: "value", down: true },
];

function Table({ rows, today, filters, set, names, onOpen }: { rows: ListRow[]; today: string; names: ReadonlyMap<string, string>; onOpen: (id: string) => void } & Pick<FieldsProps, "filters" | "set">) {
  const cell = `py-2 pr-4 align-top ${T.bodyS}`;
  return (
    <table className="w-full table-fixed border-collapse text-left">
      <caption className="sr-only">People in sales</caption>
      <thead>
        <tr className="border-b border-foreground">
          {COLUMNS.map(({ label, className, sort, down = false }) => {
            const sorted = sort !== undefined && filters.sort === sort;
            return (
              <th key={label} scope="col" aria-sort={sorted ? (filters.descending ? "descending" : "ascending") : undefined} className={`pr-4 last:pr-0 ${T.tag} text-muted ${className}`}>
                {sort ? (
                  <button
                    type="button"
                    onClick={() => set({ sort, descending: sorted ? !filters.descending : down })}
                    className={`inline-flex min-h-11 items-center gap-1 rounded-control hover:text-foreground lg-fine:min-h-10 ${sorted ? "text-foreground" : ""}`}
                  >
                    {label}
                    {sorted ? <ChevronDownIcon className={`size-4 ${filters.descending ? "" : "rotate-180"}`} /> : <SortIcon className="size-4" />}
                  </button>
                ) : (
                  label
                )}
              </th>
            );
          })}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const { person } = row;
          const contact = contactName(person);
          const value = personValueCents(person);
          const { latest } = person.activity;
          return (
            // The name's button is the way in by keyboard; a press anywhere on the row does the same.
            <tr key={person.id} onClick={() => onOpen(person.id)} className="group h-14 cursor-pointer border-b border-surface-border">
              <th scope="row" className={`${cell} font-normal`}>
                <button type="button" data-sales-person={person.id} className={`max-w-full text-left underline underline-offset-2 group-hover:decoration-2 ${T.bodySStrong} ${person.doNotContact ? "text-muted" : ""}`}>
                  <span className="line-clamp-2 break-words">{personTitle(person)}</span>
                </button>
                {contact && <span className="block truncate text-xs leading-[1.3] text-muted">{contact}</span>}
                <span className="mt-1 block empty:hidden">
                  <EventTag person={person} today={today} />
                </span>
              </th>
              <td className={cell}>{TRACK_LABELS[person.track]}</td>
              <td className={cell}>{stageLabel(person)}</td>
              <td className={`${cell} break-words`}>
                <Next row={row} today={today} />
              </td>
              <td className={`${cell} max-xl:hidden`}>{latest ? <span className={T.monoS}>{datedText(salesDay(latest.at), today)}</span> : <None />}</td>
              <td className={`${cell} truncate max-xl:hidden`}>{(person.ownerId && names.get(person.ownerId)) || <None />}</td>
              <td className={`${cell} !pr-0 text-right`}>{value === null ? <None /> : <span className={T.monoS}>{shortDollars(value)}</span>}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function PhoneRow({ row, today, onOpen }: { row: ListRow; today: string; onOpen: (id: string) => void }) {
  const { person, task } = row;
  const value = personValueCents(person);
  return (
    <li className="border-b border-surface-border">
      <button type="button" data-sales-person={person.id} onClick={() => onOpen(person.id)} className="flex min-h-18 w-full flex-col justify-center gap-1 py-3 text-left">
        <span className="flex w-full items-baseline justify-between gap-4">
          <span className={`line-clamp-2 min-w-0 break-words underline underline-offset-2 ${T.bodySStrong} ${person.doNotContact ? "text-muted" : ""}`}>{personTitle(person)}</span>{" "}
          {value !== null && <span className={`shrink-0 ${T.monoS}`}>{shortDollars(value)}</span>}
        </span>{" "}
        <span className="text-xs leading-[1.3] text-muted">{`${TRACK_LABELS[person.track]} · ${stageLabel(person)}`}</span>{" "}
        <span className="empty:hidden">
          <EventTag person={person} today={today} />
        </span>{" "}
        {nextText(person, task, today) && (
          <span className="max-w-full text-xs leading-[1.3]">
            <Next row={row} today={today} />
          </span>
        )}
      </button>
    </li>
  );
}
