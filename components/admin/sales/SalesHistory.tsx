"use client";

import { useRef, useState } from "react";
import { Notice } from "@/components/ui/Section";
import { CLOSE_REASON_LABELS, columnLabel, columnOf, LOG_LABELS, salesDay, TRACK_LABELS, type SalesAdmin, type SalesLogEntry, type SalesMark, type SalesMove } from "@/lib/sales";
import { adminTextButtonClass, T } from "../admin-ui";
import { datedText } from "./sales-text";

/** Entries shown before "Show all": fewer on a phone, where Details comes after. */
const SHOWN = 10;
const PHONE_SHOWN = 3;

interface Item {
  id: string;
  /** Something logged; otherwise a move or a mark, which can't be removed. */
  entry: SalesLogEntry | null;
  what: string;
  /** Who did it: an admin, or Gmail. Empty when nobody knows any more. */
  by: string;
  at: string;
  note: string;
}

/** Where they went. `from`: the move before it; everyone starts at To contact, so a first move there is a change of track. */
function moveText({ track, stage, step, closeReason }: SalesMove, from: SalesMove | undefined): string {
  const column = columnOf({ stage, step });
  const label = columnLabel(track, column);
  if (from ? from.track !== track : stage === "todo") {
    return column === (from ? columnOf(from) : "todo") ? `Moved to ${TRACK_LABELS[track]}` : `Moved to ${TRACK_LABELS[track]}, ${label}`;
  }
  const reason = CLOSE_REASON_LABELS[closeReason];
  return stage === "closed" ? `Marked as closed${reason ? `: ${reason}` : ""}` : `Moved to ${label}`;
}

/** What was logged, every move and every do-not-contact mark, newest first. `nameOf`: what an admin is called here. */
function historyItems(log: readonly SalesLogEntry[], moves: readonly SalesMove[], marks: readonly SalesMark[], nameOf: (by: string) => string): Item[] {
  const logged = log.map(
    (entry): Item => ({ id: entry.id, entry, what: LOG_LABELS[entry.kind], by: entry.by ? nameOf(entry.by) : entry.emailKey ? "Gmail" : "", at: entry.createdAt, note: entry.note }),
  );
  // An email Gmail read and the move it made have the same moment.
  const read = new Set(log.flatMap(({ emailKey, createdAt }) => (emailKey ? [Date.parse(createdAt)] : [])));
  const moved = moves.map(
    (move, index): Item => ({ id: move.id, entry: null, what: moveText(move, moves[index - 1]), by: move.by ? nameOf(move.by) : read.has(Date.parse(move.at)) ? "Gmail" : "", at: move.at, note: move.closeNote }),
  );
  const marked = marks.map(
    ({ id, doNotContact, by, at }): Item => ({ id, entry: null, what: doNotContact ? "Marked do not contact" : "Can be contacted again", by: by ? nameOf(by) : "", at, note: "" }),
  );
  // At the same moment, a move or a mark came of the email, so it's the newer.
  return [...logged, ...moved, ...marked].map((item, index) => ({ item, index })).sort((a, b) => Date.parse(b.item.at) - Date.parse(a.item.at) || b.index - a.index).map(({ item }) => item);
}

/** Everything that's happened with someone (docs/design/sales-crm.md §7.3). */
export default function SalesHistory({
  log,
  moves,
  marks,
  admins,
  names,
  today,
  phone,
  error,
  onRetry,
  onRemove,
}: {
  /** Null until they've loaded. */
  log: readonly SalesLogEntry[] | null;
  moves: readonly SalesMove[];
  marks: readonly SalesMark[];
  admins: readonly SalesAdmin[];
  names: ReadonlyMap<string, string>;
  today: string;
  phone: boolean;
  error: string | null;
  onRetry: () => void;
  /** Resolves with why it wasn't removed, or null. */
  onRemove: (entry: SalesLogEntry) => Promise<string | null>;
}) {
  const [all, setAll] = useState(false);
  /** Pressed once: the next press removes it. */
  const [sure, setSure] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const items = historyItems(log ?? [], moves, marks, (by) => {
    const admin = admins.find(({ name }) => name === by);
    return (admin && names.get(admin.id)) ?? by.split(/\s+/)[0];
  });
  const count = all ? items.length : phone ? PHONE_SHOWN : SHOWN;

  async function remove(entry: SalesLogEntry) {
    if (removing) return;
    if (sure !== entry.id) return setSure(entry.id);
    setRemoving(entry.id);
    setFailed(null);
    const problem = await onRemove(entry);
    setRemoving(null);
    setSure(null);
    setFailed(problem);
    if (!problem) headingRef.current?.focus();
  }

  return (
    <section aria-labelledby="sales-history" className="flex flex-col items-start gap-4">
      <h3 id="sales-history" ref={headingRef} tabIndex={-1} className={`outline-offset-2 ${T.h4}`}>
        History
      </h3>
      {error ? (
        <div className="flex flex-col items-start">
          <Notice tone="danger" role="alert">
            {error}
          </Notice>
          <button type="button" className={`${adminTextButtonClass} -ml-1`} onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : log === null ? (
        <p role="status" className={`${T.bodyS} text-muted`}>
          Loading their history…
        </p>
      ) : items.length === 0 ? (
        <p className={`${T.bodyS} text-muted`}>Nothing yet.</p>
      ) : (
        <ul className="flex w-full flex-col gap-4">
          {items.slice(0, count).map(({ id, entry, what, by, at, note }) => {
            const day = datedText(salesDay(at), today);
            return (
              <li key={id} className="flex flex-col">
                <div className="flex items-baseline justify-between gap-4">
                  <p className={`min-w-0 break-words ${T.bodySStrong}`}>
                    {what} {by && <span className="font-normal text-muted">{by}</span>}
                  </p>
                  <p className={`shrink-0 ${T.monoS}`}>{day}</p>
                </div>
                {note && <p className={`mt-1 whitespace-pre-line [overflow-wrap:anywhere] ${T.bodyS}`}>{note}</p>}
                {entry && (
                  <button
                    type="button"
                    aria-disabled={removing !== null || undefined}
                    aria-label={`${sure === id ? "Press again to remove" : "Remove"}: ${what}, ${day}`}
                    className={`${adminTextButtonClass} -mb-2 -ml-1 self-start aria-disabled:opacity-50 lg-fine:min-h-8 ${sure === id ? "!text-danger" : "!text-muted"}`}
                    onClick={() => remove(entry)}
                  >
                    {sure === id ? "Press again to remove" : "Remove"}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {failed && (
        <Notice tone="danger" role="alert">
          {failed}
        </Notice>
      )}
      {items.length > count && (
        <button
          type="button"
          className={`${adminTextButtonClass} -mb-3 -ml-1`}
          onClick={() => {
            setAll(true);
            headingRef.current?.focus();
          }}
        >
          {`Show all ${items.length}`}
        </button>
      )}
    </section>
  );
}
