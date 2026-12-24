"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { fieldClass } from "@/components/ui/Field";
import { COMPARE_EVENTS, type AnalyticsOverviewEvent } from "@/lib/api/types";
import { eventZone, formatDateShortYear } from "@/lib/format";
import { eventsMatching } from "../AnalyticsOverview";
import { STATUS_LABEL } from "../shared";

/** A list longer than this gets a search box. */
const SEARCH_FROM = 9;

/** Choosing the 2 to 5 events to compare, kept in the order they were ticked. */
export default function EventPicker({
  events,
  initial,
  apiError,
  busy,
  onCompare,
}: {
  events: AnalyticsOverviewEvent[];
  initial: string[];
  /** The API's refusal of the choice. */
  apiError: string | null;
  busy: boolean;
  onCompare: (eventIds: string[]) => void;
}) {
  const id = useId();
  const asked = initial.filter((eventId) => events.some((e) => e.eventId === eventId));
  const [chosen, setChosen] = useState(asked);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const full = chosen.length >= COMPARE_EVENTS.max;
  const shown = eventsMatching(events, search);
  // The refusal was of the choice asked for: once that changes, it's no longer about what's ticked.
  const unchanged = chosen.length === asked.length && chosen.every((eventId) => asked.includes(eventId));
  const problem = error ?? (unchanged ? apiError : null);

  function toggle(eventId: string) {
    setError(null);
    setChosen((now) => (now.includes(eventId) ? now.filter((e) => e !== eventId) : now.length < COMPARE_EVENTS.max ? [...now, eventId] : now));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (chosen.length < COMPARE_EVENTS.min) {
      setError(`Choose at least ${COMPARE_EVENTS.min} events.`);
      return;
    }
    onCompare(chosen);
  }

  return (
    <form onSubmit={submit} noValidate className="flex max-w-3xl flex-col gap-4">
      <fieldset
        aria-describedby={`${id}-count${problem ? ` ${id}-error` : ""}`}
        className="flex min-w-0 flex-col gap-3"
      >
        <legend className="dash-h4 mb-3">
          Choose {COMPARE_EVENTS.min} to {COMPARE_EVENTS.max} events
        </legend>
        {events.length >= SEARCH_FROM && (
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              // Enter while searching mustn't send the choice.
              if (e.key === "Enter") e.preventDefault();
            }}
            aria-label="Find an event"
            placeholder="Find an event"
            autoComplete="off"
            className={fieldClass}
          />
        )}
        <ul className="max-h-96 overflow-y-auto border-y border-surface-border">
          {shown.map((event) => {
            const checked = chosen.includes(event.eventId);
            const blocked = full && !checked;
            return (
              <li key={event.eventId} className="border-t border-surface-border first:border-t-0">
                <label className={`flex min-h-14 items-center gap-3 py-2 pr-2 pl-1 ${blocked ? "text-muted" : "cursor-pointer hover:bg-hover"}`}>
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 focus-visible:outline-offset-0"
                    checked={checked}
                    disabled={blocked}
                    onChange={() => toggle(event.eventId)}
                  />
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="dash-body-s font-medium break-words">{event.title || "Untitled event"}</span>
                    <span className="dash-mono-s text-muted">
                      {formatDateShortYear(event.startsAt, eventZone(event.timeZone))} · {STATUS_LABEL[event.status]}
                    </span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        {shown.length === 0 && <p className="dash-body-s text-muted">No events match &ldquo;{search.trim()}&rdquo;.</p>}
      </fieldset>
      {problem && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" className="min-h-11" busy={busy}>
          {busy ? "Comparing…" : "Compare"}
        </Button>
        <p id={`${id}-count`} aria-live="polite" className="dash-body-s text-muted">
          {chosen.length} of {COMPARE_EVENTS.max} chosen{full ? ". Untick one to choose another." : ""}
        </p>
      </div>
    </form>
  );
}
