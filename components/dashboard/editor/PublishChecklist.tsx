import Link from "next/link";
import { PAYOUTS_SETUP_HREF } from "@/components/dashboard/PayoutsRequired";

/** Something the event still needs before it can be published. */
export interface ChecklistRow {
  key: string;
  name: string;
  /** What to do, in words: "Add a title". */
  word: string;
  /** The words' id, for a control they describe. */
  wordId?: string;
  /** Where "Go to {goTo}" takes you (`id`: the control; `onGo` switches step and focuses it). */
  goTo?: { label: string; id: string };
  /** The payouts row: a link to set them up instead. */
  payoutsLink?: boolean;
}

/**
 * What the event still needs before it can be published (docs/design/event-editor.md §5.7): only what's missing.
 * Derived from the form as it stands; the server (and the save's own checks) stay the authority, and
 * nothing here blocks anything. Each row is a glyph and words, never colour alone.
 */
export default function PublishChecklist({ rows, onGo }: { rows: readonly ChecklistRow[]; onGo: (id: string) => void }) {
  return (
    <ul data-publish-checklist="" className="flex flex-col">
      {rows.map((row) => {
        const { goTo } = row;
        return (
          <li key={row.key} data-check={row.key} className="flex min-h-11 items-start gap-3 py-2">
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              className="mt-0.5 size-4 shrink-0 text-danger"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path d="M8 2l6.5 11.5h-13z" strokeLinejoin="round" />
              <path d="M8 6.5v3M8 11.5v.5" strokeLinecap="round" />
            </svg>
            {/* What's missing, then the way to it on its own line (always, however long the words are). */}
            <div className="flex min-w-0 flex-1 flex-col items-start">
              <p className="flex flex-wrap gap-x-3 gap-y-1">
                <span className="text-sm leading-5 font-semibold">{row.name}</span>
                <span id={row.wordId} className="text-sm leading-5 text-muted">
                  {row.word}
                </span>
              </p>
              {goTo && (
                <button
                  type="button"
                  onClick={() => onGo(goTo.id)}
                  aria-label={`Go to ${goTo.label}: ${row.word}`}
                  className="inline-flex min-h-11 items-center text-sm underline underline-offset-4"
                >
                  Go to {goTo.label}
                </button>
              )}
              {row.payoutsLink && (
                <Link
                  href={PAYOUTS_SETUP_HREF}
                  className="inline-flex min-h-11 items-center text-sm font-semibold text-accent underline underline-offset-4"
                >
                  Set up payouts
                </Link>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Nothing missing: one line, a glyph and words. */
export function PublishReady({ children }: { children: string }) {
  return (
    <p data-publish-ready="" className="flex items-center gap-3 text-sm leading-5 font-semibold text-foreground">
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="size-4 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
      >
        <path d="M3 8.5l3.5 3.5L13 4.5" />
      </svg>
      {children}
    </p>
  );
}
