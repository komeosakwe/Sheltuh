"use client";

import { useRef, useState } from "react";
import { Notice } from "@/components/ui/Section";
import { CLOSE_REASON_LABELS, columnLabel, columnOf, LOG_LABELS, salesDay, type SalesLogEntry, type SalesMove } from "@/lib/sales";
import { adminTextButtonClass, T } from "../admin-ui";
import { datedText } from "./sales-text";

/** Entries shown before "Show all": fewer on a phone, where Details comes after. */
const SHOWN = 10;
const PHONE_SHOWN = 3;

interface Item {
  id: string;
  /** Something logged; a move otherwise, which can't be removed. */
  entry: SalesLogEntry | null;
  what: string;
  /** Who did it: an admin, or Gmail. */
  by: string;
  at: string;
  note: string;
}

function moveText({ track, stage, step, closeReason }: SalesMove): string {
  const reason = CLOSE_REASON_LABELS[closeReason];
  return stage === "closed" ? `Marked as closed${reason ? `: ${reason}` : ""}` : `Moved to ${columnLabel(track, columnOf({ stage, step }))}`;
}

/** What was logged and every move, newest first. */
function historyItems(log: readonly SalesLogEntry[], moves: readonly SalesMove[]): Item[] {
  const logged = log.map((entry): Item => ({ id: entry.id, entry, what: LOG_LABELS[entry.kind], by: entry.by ?? "Gmail", at: entry.createdAt, note: entry.note }));
  const moved = moves.map((move): Item => ({ id: move.id, entry: null, what: moveText(move), by: move.by ?? "Gmail", at: move.at, note: move.closeNote }));
  // An email and the move it made have the same moment: the move came of it, so it's the newer.
  return [...logged, ...moved].map((item, index) => ({ item, index })).sort((a, b) => Date.parse(b.item.at) - Date.parse(a.item.at) || b.index - a.index).map(({ item }) => item);
}

/** Everything that's happened with someone (docs/design/sales-crm.md §7.3). */
export default function SalesHistory({
  log,
  moves,
  today,
  phone,
  error,
  onRetry,
  onRemove,
}: {
  /** Null until they've loaded. */
  log: readonly SalesLogEntry[] | null;
  moves: readonly SalesMove[];
  today: string;
  phone: boolean;
  error: string | null;
  onRetry: () => void;
  /** Resolves with why it wasn't removed, or null. */
  onRemove: (entry: SalesLogEntry) => Promise<string | null>;
}) {
  const [all, setAll] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const items = historyItems(log ?? [], moves);
  const count = all ? items.length : phone ? PHONE_SHOWN : SHOWN;

  async function remove(entry: SalesLogEntry) {
    if (removing) return;
    setRemoving(entry.id);
    setFailed(null);
    const problem = await onRemove(entry);
    setRemoving(null);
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
          <button type="button" className={adminTextButtonClass} onClick={onRetry}>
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
                    {what} <span className="font-normal text-muted">{by}</span>
                  </p>
                  <p className={`shrink-0 ${T.monoS}`}>{day}</p>
                </div>
                {note && <p className={`mt-1 whitespace-pre-line [overflow-wrap:anywhere] ${T.bodyS}`}>{note}</p>}
                {entry && (
                  <button
                    type="button"
                    disabled={removing !== null}
                    aria-label={`Remove: ${what}, ${day}`}
                    className={`${adminTextButtonClass} -mb-2 -ml-1 self-start !text-muted disabled:opacity-50 lg-fine:min-h-8`}
                    onClick={() => remove(entry)}
                  >
                    Remove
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
          className={`${adminTextButtonClass} -ml-1`}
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
