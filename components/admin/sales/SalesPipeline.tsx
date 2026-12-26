"use client";

import Link from "next/link";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDownIcon } from "@/components/dashboard/ui/icons";
import FilterDropdown from "@/components/ui/FilterDropdown";
import ScrollHint from "@/components/ui/ScrollHint";
import { useIsDesktop } from "@/components/ui/useIsDesktop";
import {
  boardColumns,
  columnLabel,
  isWhose,
  SALES_TRACKS,
  TRACK_LABELS,
  type SalesBoardCard,
  type SalesBoardColumn,
  type SalesCard as Person,
  type SalesColumnKey,
  type SalesTrack,
} from "@/lib/sales";
import { adminButtonClass, AdminChip, AdminChips, AdminEmpty, adminTextButtonClass, T } from "../admin-ui";
import SalesCard from "./SalesCard";
import { chipsClass, WhoseFilter, type WhoseProps } from "./sales-parts";
import { dollarsText, NOBODY_YET, peopleText, whoseText } from "./sales-text";
import { useCardDrag } from "./useCardDrag";

/** Cards a column shows before "Show 20 more". */
const SHOWN = 20;

/** Where focus goes when someone has moved off the screen: the next card in the column they left, or its heading. */
export interface MoveOrigin {
  from: SalesColumnKey;
  next: string | null;
}

interface Props extends WhoseProps {
  people: readonly Person[];
  /** Whose moves are being saved: they're in `people` where they're going. */
  saving: ReadonlySet<string>;
  track: SalesTrack;
  onTrack: (track: SalesTrack) => void;
  today: string;
  /** The List, with this track's closed people. */
  closedHref: string;
  onClosed: () => void;
  /** A move that wasn't saved. */
  notice: ReactNode;
  onOpen: (id: string) => void;
  onMove: (id: string, origin: MoveOrigin) => void;
  onDrop: (id: string, to: SalesColumnKey) => void;
  onDragging: (dragging: boolean) => void;
  onAdd: () => void;
}

/** One track's stages side by side, or on a phone one under another (docs/design/sales-crm.md §5). */
export default function SalesPipeline(props: Props) {
  const { people, track, onTrack, today, closedHref, onClosed, notice, onAdd, whose, onWhose, me, names, admins } = props;
  const desktop = useIsDesktop();
  const onTrackPeople = people.filter((person) => person.track === track);
  const { columns, closed } = boardColumns(
    onTrackPeople.filter((person) => isWhose(person, whose, admins)),
    track,
    today,
  );
  const label = TRACK_LABELS[track].toLowerCase();
  const shown = columns.some(({ cards }) => cards.length > 0) || closed > 0;
  const filter = { whose, onWhose, me, names, admins };

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {desktop ? (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <AdminChips label="Track" className={chipsClass}>
            {SALES_TRACKS.map((value) => (
              <AdminChip key={value} pressed={track === value} onClick={() => onTrack(value)}>
                {TRACK_LABELS[value]}
              </AdminChip>
            ))}
          </AdminChips>
          <WhoseFilter {...filter} />
        </div>
      ) : (
        <div className="flex flex-wrap gap-2 *:min-w-fit *:grow *:basis-32">
          <FilterDropdown label="Track" active={false} value={track} onChange={(event) => onTrack(event.target.value as SalesTrack)}>
            {SALES_TRACKS.map((value) => (
              <option key={value} value={value}>
                {TRACK_LABELS[value]}
              </option>
            ))}
          </FilterDropdown>
          <WhoseFilter {...filter} />
        </div>
      )}

      {notice}

      {onTrackPeople.length === 0 ? (
        <AdminEmpty
          title={NOBODY_YET[track]}
          action={
            <button type="button" className={adminButtonClass("outline")} onClick={onAdd}>
              Add people
            </button>
          }
        />
      ) : !shown ? (
        <div className="flex flex-col items-start gap-2">
          <p className={T.bodyM}>
            {whose === "none" ? `Everyone in ${label} has an owner.` : whose === me ? `You have nobody in ${label}.` : `${whoseText(whose, me, names)} has nobody in ${label}.`}
          </p>
          <button type="button" className={`${adminTextButtonClass} -ml-1`} onClick={() => onWhose("all")}>
            Show everyone
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {/* Another track or owner starts from the top: the first 20 of each, and the stage that needs someone. */}
          {desktop ? <Board key={`${track} ${whose}`} columns={columns} {...props} /> : <Stages key={`${track} ${whose}`} columns={columns} {...props} />}
          {closed > 0 && (
            <p className={T.bodyS}>
              {`${closed} closed · `}
              <Link
                href={closedHref}
                onNavigate={(event) => {
                  event.preventDefault();
                  onClosed();
                }}
                className={`${adminTextButtonClass} lg-fine:min-h-10`}
              >
                See them in the list
              </Link>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** "Contacted, 12 people, A$1,900": a stage as screen readers hear it. */
const columnName = ({ label, cards, valueCents }: SalesBoardColumn) =>
  [label, peopleText(cards.length), valueCents !== null && dollarsText(valueCents)].filter(Boolean).join(", ");

type ColumnsProps = Props & { columns: SalesBoardColumn[] };

/** How many cards each column shows, and a button's worth more, with focus on the first of them. */
function useShown() {
  const [shown, setShown] = useState<Partial<Record<SalesColumnKey, number>>>({});
  const count = (key: SalesColumnKey) => shown[key] ?? SHOWN;
  return {
    count,
    more(key: SalesColumnKey, first: SalesBoardCard) {
      setShown((current) => ({ ...current, [key]: count(key) + SHOWN }));
      requestAnimationFrame(() => cardButton(first.person.id)?.focus());
    },
  };
}
const cardButton = (id: string) => document.querySelector<HTMLElement>(`[data-sales-card="${CSS.escape(id)}"] [data-card-link]`);

/** The cards of a column, 8px apart, the first 20 and then 20 more a press. */
function Cards({ column, props, shown, drag }: { column: SalesBoardColumn; props: ColumnsProps; shown: ReturnType<typeof useShown>; drag?: ReturnType<typeof useCardDrag> }) {
  const { admins, today, saving, onOpen, onMove } = props;
  const count = shown.count(column.key);
  if (column.cards.length === 0) return <p className={`${T.bodyS} text-muted`}>Nobody here</p>;
  return (
    <>
      <ul className="flex flex-col gap-2">
        {column.cards.slice(0, count).map((card, index) => {
          const { id } = card.person;
          const next = column.cards[index + 1] ?? column.cards[index - 1];
          return (
            <li key={id} onPointerDown={drag && !saving.has(id) ? (event) => drag.onPointerDown(event, id, column.key) : undefined}>
              <SalesCard
                card={card}
                admins={admins}
                today={today}
                saving={saving.has(id)}
                faded={drag?.drag?.id === id}
                onOpen={() => onOpen(id)}
                onMove={() => onMove(id, { from: column.key, next: next?.person.id ?? null })}
              />
            </li>
          );
        })}
      </ul>
      {column.cards.length > count && (
        <button type="button" className={`${adminTextButtonClass} mt-2 -ml-1 lg-fine:min-h-10`} onClick={() => shown.more(column.key, column.cards[count])}>
          {`Show ${Math.min(SHOWN, column.cards.length - count)} more`} <span className="sr-only">{`in ${column.label}`}</span>
        </button>
      )}
    </>
  );
}

/** Arrow keys go between cards; they stop at the ends. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  if (!(event.target instanceof HTMLElement) || !event.target.matches("[data-card-link]") || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const lists = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-sales-column]")].map((column) => [...column.querySelectorAll<HTMLElement>("[data-card-link]")]);
  const at = lists.findIndex((list) => list.includes(event.target as HTMLElement));
  const row = lists[at]?.indexOf(event.target) ?? -1;
  const beside = (list?: HTMLElement[]) => list?.[Math.min(row, list.length - 1)];
  const target = {
    ArrowUp: () => lists[at][row - 1],
    ArrowDown: () => lists[at][row + 1],
    ArrowLeft: () => beside(lists.slice(0, at).findLast((list) => list.length > 0)),
    ArrowRight: () => beside(lists.slice(at + 1).find((list) => list.length > 0)),
    Home: () => lists[at][0],
    End: () => lists[at].at(-1),
  }[event.key];
  if (row < 0 || !target) return;
  event.preventDefault();
  target()?.focus();
}

/** From 1024px: a column a stage. Scrolls sideways inside itself when they don't all fit. */
function Board(props: ColumnsProps) {
  const { columns, track, admins, today, onDrop, onDragging } = props;
  const boardRef = useRef<HTMLDivElement>(null);
  const cards = useCardDrag({ boardRef, onDrop, onDragging });
  const shown = useShown();
  const { drag, copyRef } = cards;
  const dragged = drag && columns.flatMap((column) => column.cards).find((card) => card.person.id === drag.id);

  return (
    <>
      <p className="sr-only">Use the arrow keys to go between cards. Use Move to change someone’s stage.</p>
      {/* 4px outside the columns, or the cards' focus rings are cut off. */}
      <ScrollHint className="-m-1">
        <div ref={boardRef} onKeyDown={moveFocus} className="relative grid auto-cols-[minmax(10.75rem,1fr)] grid-flow-col gap-3 overflow-x-auto p-1">
          {columns.map((column) => (
            <section
              key={column.key}
              aria-labelledby={`sales-column-${column.key}`}
              data-sales-column={column.key}
              className={`flex min-h-60 min-w-0 flex-col rounded-control ${
                drag && drag.over === column.key && drag.over !== drag.from ? "outline-offset-2 outline-dashed outline-(length:--stroke-control) outline-foreground" : ""
              }`}
            >
              <h2 id={`sales-column-${column.key}`} tabIndex={-1} className="mb-3 flex flex-col gap-1 border-b border-foreground pb-2 outline-offset-2">
                <span className="sr-only">{columnName(column)}</span>
                <span aria-hidden="true" className="flex items-baseline justify-between gap-2">
                  <span className={`min-w-0 ${T.bodySStrong}`}>{column.label}</span>
                  <span className={`font-normal ${T.monoS} text-muted`}>{column.cards.length}</span>
                </span>
                <span aria-hidden="true" className={`min-h-4 font-normal ${T.monoS}`}>
                  {column.valueCents !== null && dollarsText(column.valueCents)}
                </span>
              </h2>
              <Cards column={column} props={props} shown={shown} drag={cards} />
            </section>
          ))}
        </div>
      </ScrollHint>
      {drag &&
        dragged &&
        createPortal(
          <div ref={copyRef} inert aria-hidden="true" data-sales-dragged="" className="pointer-events-none fixed z-50" style={{ left: drag.left, top: drag.top, width: drag.width }}>
            <SalesCard
              card={dragged}
              admins={admins}
              today={today}
              foot={drag.over && drag.over !== drag.from ? `Move to ${columnLabel(track, drag.over)}` : `Still in ${columnLabel(track, drag.from)}`}
            />
          </div>,
          document.body,
        )}
    </>
  );
}

/** Below 1024px: stages you open. Closed, they all fit on one screen. */
function Stages(props: ColumnsProps) {
  const { columns } = props;
  const shown = useShown();
  const [open, setOpen] = useState<ReadonlySet<SalesColumnKey>>(() => {
    const first = columns.find(({ cards }) => cards.some((card) => card.needsYou)) ?? columns.find(({ cards }) => cards.length > 0);
    return new Set(first ? [first.key] : []);
  });
  const toggle = (key: SalesColumnKey) => {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  };

  return (
    <div className="flex flex-col">
      {columns.map((column) => {
        const { key, cards, label, valueCents } = column;
        const isOpen = open.has(key) && cards.length > 0;
        const row = (
          <>
            <span className="sr-only">{columnName(column)}</span>
            <span aria-hidden="true" className={`min-w-0 flex-1 text-left break-words ${T.bodySStrong}`}>
              {label}
            </span>
            <span aria-hidden="true" className={`text-right font-normal ${T.monoS}`}>
              {cards.length}
            </span>
            <span aria-hidden="true" className={`w-18 text-right font-normal ${T.monoS}`}>
              {valueCents !== null && dollarsText(valueCents)}
            </span>
          </>
        );
        return (
          <section key={key} aria-labelledby={`sales-column-${key}`} className="border-b border-surface-border">
            <h2 id={`sales-column-${key}`} tabIndex={-1} className="outline-offset-2">
              {cards.length > 0 ? (
                <button type="button" aria-expanded={isOpen} aria-controls={`sales-stage-${key}`} onClick={() => toggle(key)} className="flex min-h-14 w-full items-center gap-2">
                  {row}
                  <ChevronDownIcon className={`size-5 motion-safe:transition-transform motion-safe:duration-150 ${isOpen ? "rotate-180" : ""}`} />
                </button>
              ) : (
                <span className="flex min-h-14 items-center gap-2 pr-7 text-muted">{row}</span>
              )}
            </h2>
            <div id={`sales-stage-${key}`} hidden={!isOpen} className="pb-4">
              {isOpen && <Cards column={column} props={props} shown={shown} />}
            </div>
          </section>
        );
      })}
    </div>
  );
}
