"use client";

import { useEffect, useId, useState } from "react";
import { searchContentEvents } from "@/lib/api/content-board";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatDayMonth } from "@/lib/format";
import type { ContentEventRef } from "@/lib/content-board";
import { adminInputClass, adminTextButtonClass, T } from "../admin-ui";

/** How long typing pauses before a search. */
const TYPING_MS = 300;

/**
 * Picks published events by title: a search field, then up to 20 matches as
 * buttons. The chosen ones are listed above it with Remove. `max` 1 for an
 * item's one event; more for a campaign.
 */
export default function ContentEventPicker({
  id,
  label,
  chosen,
  max,
  onChange,
  error,
}: {
  id: string;
  label: string;
  chosen: readonly ContentEventRef[];
  max: number;
  onChange: (events: ContentEventRef[]) => void;
  error?: string;
}) {
  const { getAccessToken } = useAuth();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ q: string; events: ContentEventRef[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const listId = useId();
  const full = chosen.length >= max;
  const q = query.trim();

  useEffect(() => {
    if (!q || full) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchContentEvents(q, getAccessToken, controller.signal)
        .then(({ events }) => {
          setFailed(false);
          setFound({ q, events });
        })
        .catch(() => {
          if (!controller.signal.aborted) setFailed(true);
        });
    }, TYPING_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, full, getAccessToken]);

  const matches = found && found.q === q ? found.events.filter((event) => !chosen.some((c) => c.id === event.id)) : [];

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className={T.bodySStrong}>
        {label}
      </label>
      {chosen.length > 0 && (
        <ul className="flex flex-col gap-1">
          {chosen.map((event) => (
            <li key={event.id} className="flex items-center justify-between gap-2 border-b border-surface-border py-1">
              <span className="min-w-0">
                <span className={`block break-words ${T.bodyM}`}>{event.title}</span>
                <span className={`${T.monoS} text-muted`}>{formatDayMonth(event.startsAt)}</span>
              </span>
              <button type="button" aria-label={`Remove ${event.title}`} onClick={() => onChange(chosen.filter((c) => c.id !== event.id))} className={adminTextButtonClass}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <>
          <input
            id={id}
            type="search"
            autoComplete="off"
            placeholder="Search events by name"
            value={query}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            aria-controls={listId}
            onChange={(event) => setQuery(event.target.value)}
            className={adminInputClass}
          />
          <ul id={listId} aria-label="Matching events" className="flex flex-col empty:hidden">
            {q &&
              matches.map((event) => (
                <li key={event.id}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange([...chosen, event]);
                      setQuery("");
                    }}
                    className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-control px-2 text-left hover:bg-hover ${T.bodyS}`}
                  >
                    <span className="min-w-0 break-words">{event.title}</span>
                    <span className={`${T.monoS} shrink-0 text-muted`}>{formatDayMonth(event.startsAt)}</span>
                  </button>
                </li>
              ))}
          </ul>
          {q && found?.q === q && matches.length === 0 && <p className={`${T.bodyS} text-muted`}>No published events match.</p>}
          {failed && <p className="text-sm text-danger error-icon">Couldn’t search events. Try again.</p>}
        </>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-danger error-icon">
          {error}
        </p>
      )}
    </div>
  );
}
