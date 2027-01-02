"use client";

import type { KeyboardEvent } from "react";
import InitialsAvatar from "@/components/ui/InitialsAvatar";
import { CONTENT_STAGES, nextStage, STAGE_LABELS, type ContentItem, type ContentPerson, type ContentStage } from "@/lib/content-board";
import { adminCardClass, adminTextButtonClass, T } from "../admin-ui";
import { kindLine, resultsText, scheduleText, type Lookups } from "./content-parts";

/**
 * The Board (docs/architecture-content-board.md): a column for each stage,
 * side by side from 1024px and one under another below. Each card moves a
 * stage back or on with its buttons, or from the keyboard: on a card's title,
 * the arrow keys go between cards and Shift with ← or → moves it.
 */
export default function ContentBoardView({
  items,
  team,
  names,
  saving,
  onOpen,
  onMove,
  onAdd,
}: {
  items: readonly ContentItem[];
  team: readonly ContentPerson[];
  names: Lookups;
  /** Items whose move is being saved. */
  saving: ReadonlySet<string>;
  onOpen: (item: ContentItem) => void;
  onMove: (item: ContentItem, to: ContentStage) => void;
  onAdd: (stage: ContentStage) => void;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const target = event.target as HTMLElement;
    if (!target.matches("[data-card-link]")) return;
    const id = target.closest<HTMLElement>("[data-content-card]")?.dataset.contentCard;
    const item = items.find((i) => i.id === id);
    if (!item) return;
    if (event.shiftKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      const to = nextStage(item.stage, event.key === "ArrowRight" ? 1 : -1);
      event.preventDefault();
      if (to && !saving.has(item.id)) onMove(item, to);
      return;
    }
    const board = event.currentTarget;
    const columns = [...board.querySelectorAll<HTMLElement>("[data-content-column]")].map((column) => [...column.querySelectorAll<HTMLElement>("[data-card-link]")]);
    const col = columns.findIndex((list) => list.includes(target));
    const row = columns[col]?.indexOf(target) ?? -1;
    const beside = (list?: HTMLElement[]) => list?.[Math.min(row, list.length - 1)];
    const move: Record<string, () => HTMLElement | undefined> = {
      ArrowUp: () => columns[col][row - 1],
      ArrowDown: () => columns[col][row + 1],
      ArrowLeft: () => beside(columns.slice(0, col).findLast((list) => list.length > 0)),
      ArrowRight: () => beside(columns.slice(col + 1).find((list) => list.length > 0)),
    };
    const next = move[event.key];
    if (!next || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    next()?.focus();
  }

  return (
    <>
      <p id="content-board-keys" className="sr-only">
        Use the arrow keys to go between cards. Shift with the left or right arrow moves a card to the stage before or after.
      </p>
      <div onKeyDown={onKeyDown} className="grid grid-cols-1 gap-6 lg:grid-cols-5 lg:gap-3" data-content-board="">
        {CONTENT_STAGES.map((stage) => {
          const cards = items.filter((item) => item.stage === stage);
          return (
            <section key={stage} aria-labelledby={`content-column-${stage}`} data-content-column={stage} className="flex min-w-0 flex-col">
              <h2 id={`content-column-${stage}`} className="mb-3 flex items-baseline justify-between gap-2 border-b border-foreground pb-2">
                <span className={T.bodySStrong}>{STAGE_LABELS[stage]}</span>
                <span className={`${T.monoS} text-muted`}>
                  {cards.length}
                  <span className="sr-only">{cards.length === 1 ? " item" : " items"}</span>
                </span>
              </h2>
              <ul className="flex flex-col gap-2">
                {cards.map((item) => (
                  <li key={item.id}>
                    <Card item={item} team={team} names={names} saving={saving.has(item.id)} onOpen={onOpen} onMove={onMove} />
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => onAdd(stage)} aria-label={`Add an item to ${STAGE_LABELS[stage]}`} className={`${adminTextButtonClass} mt-1 self-start lg-fine:min-h-10`}>
                Add
              </button>
            </section>
          );
        })}
      </div>
    </>
  );
}

function Card({
  item,
  team,
  names,
  saving,
  onOpen,
  onMove,
}: {
  item: ContentItem;
  team: readonly ContentPerson[];
  names: Lookups;
  saving: boolean;
  onOpen: (item: ContentItem) => void;
  onMove: (item: ContentItem, to: ContentStage) => void;
}) {
  const back = nextStage(item.stage, -1);
  const on = nextStage(item.stage, 1);
  const when = scheduleText(item);
  const event = item.eventId ? names.events.get(item.eventId) : null;
  const owner = team.findIndex((person) => person.id === item.ownerId);
  const results = resultsText(item);
  const moveClass = `${adminTextButtonClass} relative z-10 aria-disabled:cursor-not-allowed aria-disabled:no-underline lg-fine:min-h-10`;

  return (
    <div
      data-content-card={item.id}
      className={`${adminCardClass} relative flex min-w-0 flex-col gap-1 p-4 outline-foreground hover:!border-foreground has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-2 lg:p-3 ${saving ? "opacity-60" : ""}`}
    >
      <button
        type="button"
        data-card-link=""
        aria-describedby="content-board-keys"
        onClick={() => onOpen(item)}
        className={`text-left after:absolute after:inset-0 after:rounded-card ${T.bodySStrong}`}
      >
        <span className="line-clamp-3 break-words">{item.title}</span>
      </button>
      <p className="text-xs leading-[1.3] text-muted">{kindLine(item)}</p>
      {when && <p className={T.monoS}>{when}</p>}
      {event && <p className="truncate text-xs leading-[1.3]">{event}</p>}
      {results && <p className={T.monoS}>{results}</p>}
      <div className="-mb-3 flex flex-wrap items-center gap-x-2 lg:-mb-2">
        {owner >= 0 && (
          <>
            <InitialsAvatar name={team[owner].name} index={owner} size="xs" />
            <span className="sr-only">{`Owner: ${team[owner].name}`}</span>
          </>
        )}
        <span className="ml-auto flex gap-1">
          {back && (
            <button
              type="button"
              aria-label={`Move ${item.title} back to ${STAGE_LABELS[back]}`}
              aria-disabled={saving || undefined}
              onClick={saving ? undefined : () => onMove(item, back)}
              className={moveClass}
            >
              <span aria-hidden="true">←</span>
              <span className="sr-only">Back</span>
            </button>
          )}
          {on && (
            <button
              type="button"
              aria-label={`Move ${item.title} on to ${STAGE_LABELS[on]}`}
              aria-disabled={saving || undefined}
              onClick={saving ? undefined : () => onMove(item, on)}
              className={moveClass}
            >
              {STAGE_LABELS[on]} <span aria-hidden="true">→</span>
            </button>
          )}
        </span>
      </div>
    </div>
  );
}
