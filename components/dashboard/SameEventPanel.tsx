"use client";

import { useEffect, useId, useState, type FormEvent } from "react";
import InlineReauth from "@/components/auth/InlineReauth";
import { Button } from "@/components/ui/Button";
import CategoryTag from "@/components/ui/CategoryTag";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { ApiError, type GetToken } from "@/lib/api/client";
import { getEventGroup, setEventGroup, type EventGroupOption } from "@/lib/api/event-groups";
import type { EventStatus } from "@/lib/api/types";
import type { AccountRef } from "@/lib/auth/account";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { useReauthOwner, type Reauth, type ReauthProps } from "@/lib/auth/useReauthOwner";
import { formatDayTime, zoneSuffix } from "@/lib/format";
import { placeName } from "@/lib/place";

/** This panel's name when it holds the page's sign-in form (lib/auth/useReauthOwner.ts), and its anchor. */
export const SAME_EVENT_REAUTH_OWNER = "same-event";
export const SAME_EVENT_PANEL_ID = "same-event";

export const GROUPS_NOT_ON = "Grouping dates isn’t switched on yet.";

/** What an event that isn't live says beside its date (people only see live dates). */
const STATUS_TAG: Record<EventStatus, string | null> = {
  draft: "Draft",
  pending_review: "In review",
  published: null,
  rejected: "Changes needed",
};

type LoadState =
  | { status: "loading" }
  | { status: "off" }
  | { status: "expired" }
  | { status: "error"; message: string }
  | { status: "ready"; options: EventGroupOption[] };

/** The API's own words for a refusal (4xx); `fallback` for anything else. */
function errorText(err: unknown, fallback: string): string {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 ? (err.fieldErrors?.eventIds ?? err.message) : fallback;
}

const notSwitchedOn = (err: unknown) => err instanceof ApiError && err.status === 503;

/**
 * "Same event, other dates", under the event editor (the organiser's Manage event page and the admin's edit page):
 * tick the organiser's other events that are this one on another date or in another place, and lists show them as one
 * card, with every date on the event's page (docs/architecture.md, "Dates of the same event"). Events with this
 * one's title come first; the rest are behind "Other events". What's ticked is always sent as the whole set, so
 * unticking takes a date out. An event already linked to others says so, and ticking or unticking it does them all,
 * so a group is never broken up by ticking one of its dates. Saved on its own, apart from the editor. `admin`: any
 * organiser's event.
 *
 * Until the server has grouping (503) it only says so. An expired session offers the page's one sign-in form here
 * when this panel holds it (ReauthProps), locked to the account that opened the page, and keeps the ticks.
 */
export default function SameEventPanel({
  eventId,
  admin = false,
  reauthOwner,
  onClaimReauth,
  className = "",
}: { eventId: string; admin?: boolean; className?: string } & ReauthProps) {
  const reauth = useReauthOwner(SAME_EVENT_REAUTH_OWNER, { reauthOwner, onClaimReauth });
  const claimReauth = reauth.claim;
  // Whose event this is, known from while they were signed in: the sign-in form below takes only them.
  const { owner, getOwnerToken } = useAccountOwner();
  const [attempt, setAttempt] = useState(0);
  const key = `${eventId}#${attempt}`;
  const [result, setResult] = useState<{ key: string; state: LoadState } | null>(null);
  const state: LoadState = result?.key === key ? result.state : { status: "loading" };

  useEffect(() => {
    let cancelled = false;
    getEventGroup(eventId, getOwnerToken, { admin }).then(
      ({ options }) => {
        if (!cancelled) setResult({ key, state: { status: "ready", options } });
      },
      (err: unknown) => {
        if (cancelled) return;
        if (err instanceof SessionExpiredError) {
          setResult({ key, state: { status: "expired" } });
          claimReauth();
        } else {
          setResult({
            key,
            state: notSwitchedOn(err)
              ? { status: "off" }
              : { status: "error", message: errorText(err, "Couldn’t load your other events. Try again.") },
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [eventId, admin, getOwnerToken, key, claimReauth]);

  function retry() {
    reauth.release();
    setAttempt((n) => n + 1);
  }

  return (
    <section
      id={SAME_EVENT_PANEL_ID}
      aria-labelledby="same-event-heading"
      className={`flex scroll-mt-24 flex-col gap-4 ${className}`.trim()}
    >
      <div>
        <h2 id="same-event-heading" className="font-heading text-xl leading-6">
          Same event, other dates
        </h2>
        {state.status !== "off" && (
          <p className="mt-1 max-w-2xl text-sm text-muted">
            Is this event on more than one date, or in more than one place? Tick the others. People see one card, then
            choose their date.
          </p>
        )}
      </div>
      {state.status === "loading" && <LoadingState text="Loading…" />}
      {state.status === "off" && <p className="text-sm text-muted">{GROUPS_NOT_ON}</p>}
      {(state.status === "error" || state.status === "expired") && (
        <div className="flex flex-col items-start gap-3">
          {state.status === "expired" ? (
            <SessionExpired then="try again" owner={owner} reauth={reauth} onSignedIn={retry} />
          ) : (
            <Notice tone="danger" role="alert">
              {state.message}
            </Notice>
          )}
          <Button variant="outline" size="sm" className="min-h-11" onClick={retry}>
            Try again
          </Button>
        </div>
      )}
      {state.status === "ready" &&
        (state.options.length === 0 ? (
          <p className="text-sm">No other upcoming events to link yet.</p>
        ) : (
          <DatesForm
            key={key}
            eventId={eventId}
            admin={admin}
            initial={state.options}
            owner={owner}
            getToken={getOwnerToken}
            reauth={reauth}
            onOff={() => setResult({ key, state: { status: "off" } })}
          />
        ))}
    </section>
  );
}

/** The session ran out: sign in right here when this panel holds the page's form, so the ticks are kept. */
function SessionExpired({
  then,
  owner,
  reauth,
  onSignedIn,
}: {
  then: string;
  owner: AccountRef | undefined;
  reauth: Reauth;
  onSignedIn: () => void;
}) {
  return (
    <div className="border-l-2 border-danger py-1 pl-4 text-sm text-foreground">
      <p role="alert">
        Your session has expired. Sign in again{reauth.owned ? " below" : ""}, then {then}.
      </p>
      {reauth.owned && <InlineReauth expectedAccount={owner} onSignedIn={onSignedIn} />}
    </div>
  );
}

const selectedIds = (options: EventGroupOption[]) => options.filter((option) => option.selected).map((option) => option.eventId);

function savedMessage(count: number): string {
  const what = count === 0 ? "Saved. This event has its own card." : `Saved. Linked to ${count} other ${count === 1 ? "date" : "dates"}.`;
  return `${what} It can take a few minutes to show.`;
}

function DatesForm({
  eventId,
  admin,
  initial,
  owner,
  getToken,
  reauth,
  onOff,
}: {
  eventId: string;
  admin: boolean;
  initial: EventGroupOption[];
  owner: AccountRef | undefined;
  getToken: GetToken;
  reauth: Reauth;
  /** Saving found that grouping isn't switched on. */
  onOff: () => void;
}) {
  const [options, setOptions] = useState(initial);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(selectedIds(initial)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  /** What the last save did, announced. */
  const [saved, setSaved] = useState("");
  const [othersOpen, setOthersOpen] = useState(() => initial.every((option) => !option.sameTitle && !option.selected));

  // Suggested: this event's title, and whatever's linked already. The rest wait behind "Other events".
  const suggested = options.filter((option) => option.sameTitle || option.selected);
  const others = options.filter((option) => !option.sameTitle && !option.selected);

  function toggle(option: EventGroupOption, on: boolean) {
    if (busy) return;
    // With the dates it's already linked to: ticking it alone would take it away from them.
    const ids = [option.eventId, ...option.otherGroup];
    const also = option.otherGroup.length;
    setSaved(also === 0 ? "" : `${on ? "Ticked" : "Unticked"} with its ${also} linked ${also === 1 ? "date" : "dates"}.`);
    // So the ones that moved with it can be seen.
    if (ids.some((id) => others.some((other) => other.eventId === id && id !== option.eventId))) setOthersOpen(true);
    setTicked((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  function clearExpired() {
    setExpired(false);
    reauth.release();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(null);
    setSaved("");
    if (expired) clearExpired();
    setBusy(true);
    try {
      // The whole set, in the list's order: anything left out leaves the group. A linked date the list is too long to
      // show goes with its group all the same.
      const listed = options.map((option) => option.eventId).filter((id) => ticked.has(id));
      const ids = [...listed, ...[...ticked].filter((id) => !listed.includes(id))];
      const next = await setEventGroup(eventId, ids, getToken, { admin });
      const now = selectedIds(next.options);
      setOptions(next.options);
      setTicked(new Set(now));
      setSaved(savedMessage(now.length));
    } catch (err) {
      if (err instanceof SessionExpiredError) {
        setExpired(true);
        reauth.claim();
      } else if (notSwitchedOn(err)) onOff();
      else setError(errorText(err, "Couldn’t save the dates. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const row = (option: EventGroupOption) => (
    <OptionRow
      key={option.eventId}
      option={option}
      linkedNote={linkedNote(option, options)}
      ticked={ticked.has(option.eventId)}
      onToggle={toggle}
    />
  );

  return (
    <form noValidate onSubmit={submit} className="flex flex-col items-start gap-4">
      <fieldset aria-describedby={error ? "same-event-error" : undefined} className="w-full min-w-0">
        <legend className="sr-only">Other dates of this event</legend>
        {suggested.length > 0 && <ul className="border-t border-surface-border">{suggested.map(row)}</ul>}
        {others.length > 0 && (
          // Open when there's nothing to suggest, so there's always something to tick.
          <details open={othersOpen} onToggle={(event) => setOthersOpen(event.currentTarget.open)}>
            <summary className="flex min-h-11 w-fit cursor-pointer items-center text-sm font-semibold underline underline-offset-4">
              Other events ({others.length})
            </summary>
            <ul className="border-t border-surface-border">{others.map(row)}</ul>
          </details>
        )}
      </fieldset>
      {error && (
        <div id="same-event-error">
          <Notice tone="danger" role="alert">
            {error}
          </Notice>
        </div>
      )}
      {expired && <SessionExpired then="save again" owner={owner} reauth={reauth} onSignedIn={clearExpired} />}
      <Button type="submit" variant="solid" size="sm" className="min-h-11" busy={busy}>
        {busy ? "Saving…" : "Save dates"}
      </Button>
      <p role="status" className="text-sm empty:sr-only">
        {saved}
      </p>
    </form>
  );
}

const whenOf = (option: EventGroupOption) =>
  `${formatDayTime(option.startsAt, new Date(), option.timeZone)}${zoneSuffix(option.timeZone, option.state, option.startsAt)}`;

/** How many linked dates a row names before it just counts the rest. */
const LINKED_NAMED = 3;

/** What a row says when its event is already linked to others: which, and that they move together. */
function linkedNote(option: EventGroupOption, options: EventGroupOption[]): string | null {
  const count = option.otherGroup.length;
  if (count === 0) return null;
  const named = option.otherGroup
    .flatMap((id) => options.find((other) => other.eventId === id) ?? [])
    .slice(0, LINKED_NAMED)
    .map((other) => [whenOf(other), placeName(other.suburb, other.state)].filter(Boolean).join(", "));
  const rest = count - named.length;
  const which = named.length === 0 ? `${count} other ${count === 1 ? "date" : "dates"}` : named.join("; ");
  return `Already one card with ${which}${named.length > 0 && rest > 0 ? ` and ${rest} more` : ""}. They’re ticked together.`;
}

function OptionRow({
  option,
  linkedNote,
  ticked,
  onToggle,
}: {
  option: EventGroupOption;
  linkedNote: string | null;
  ticked: boolean;
  onToggle: (option: EventGroupOption, on: boolean) => void;
}) {
  const noteId = useId();
  const when = whenOf(option);
  const where = [option.venueName.trim(), placeName(option.suburb, option.state)].filter(Boolean).join(", ");
  const tag = STATUS_TAG[option.status];
  return (
    <li className="border-b border-surface-border">
      <label className="flex min-h-11 cursor-pointer items-center gap-3 py-2 hover:bg-surface">
        <input
          type="checkbox"
          checked={ticked}
          onChange={(event) => onToggle(option, event.target.checked)}
          aria-describedby={linkedNote ? noteId : undefined}
          className="size-5 shrink-0"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium break-words">{option.title}</span>{" "}
          <span className="font-mono text-xs leading-4 break-words text-muted">{[when, where].filter(Boolean).join(" · ")}</span>
        </span>{" "}
        {tag && (
          <CategoryTag tone="neutral" className="shrink-0">
            {tag}
          </CategoryTag>
        )}
      </label>
      {linkedNote && (
        <p id={noteId} className="pb-2 pl-8 text-xs break-words text-muted">
          {linkedNote}
        </p>
      )}
    </li>
  );
}
