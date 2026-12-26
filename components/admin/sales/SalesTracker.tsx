"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { getSales, updateSalesPerson } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  logByPerson,
  nextStep,
  personTitle,
  SALES_STAGES,
  SALES_TRACKS,
  salesDay,
  STAGE_LABELS,
  TRACK_LABELS,
  trackSummary,
  type DueStep,
  type SalesBoard,
  type SalesLogEntry,
  type SalesPerson,
  type SalesTrack,
} from "@/lib/sales";
import { actionErrorText } from "../action-error";
import { adminButtonClass, adminCardClass, AdminSearch, adminTextButtonClass, T } from "../admin-ui";
import SalesAddSheet from "./SalesAddSheet";
import SalesMailBar from "./SalesMailBar";
import SalesPersonSheet from "./SalesPersonSheet";
import SalesTargetsSheet from "./SalesTargetsSheet";
import { dueText, stepText } from "./sales-text";

type Open = { kind: "add"; track: SalesTrack } | { kind: "targets" } | { kind: "person"; id: string } | null;
/** How many people a column lists under the next one before "See all". */
const THEN_SHOWN = 4;

/**
 * /admin/sales (docs/architecture.md, "Sales tracker"): hosts, sponsors and
 * funding side by side, each with today's target, the one person to contact
 * next and who comes after. Everything else is in the person's own sheet.
 */
export default function SalesTracker() {
  const { getAccessToken } = useAuth();
  const now = useMinuteNow();
  const [board, setBoard] = useState<SalesBoard | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<Open>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [closing, setClosing] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    getSales(getAccessToken).then(
      (value) => {
        if (cancelled) return;
        setBoard(value);
        setLoadError(null);
      },
      (err: unknown) => {
        if (!cancelled) setLoadError(actionErrorText(err, "Couldn’t load the tracker. Try again."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, getAccessToken]);

  // Back from Gmail in another tab: what was sent or answered meanwhile. Not under an open sheet, which may hold a half-written email.
  const watching = open === null;
  useEffect(() => {
    if (!watching) return;
    const refresh = () => {
      if (document.visibilityState === "visible") setAttempt((n) => n + 1);
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [watching]);

  const logs = useMemo(() => logByPerson(board?.log ?? []), [board]);

  if (!board || now === null) {
    if (!loadError) return <LoadingState text="Loading…" />;
    return (
      <div className="flex flex-col items-start gap-4">
        <Notice tone="danger" role="alert">
          {loadError}
        </Notice>
        <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  }

  const today = salesDay(now);
  const person = open?.kind === "person" ? board.people.find((p) => p.id === open.id) : undefined;
  const change = (update: (current: SalesBoard) => SalesBoard) => setBoard((current) => current && update(current));
  const putPerson = (next: SalesPerson) => change((b) => ({ ...b, people: b.people.map((p) => (p.id === next.id ? next : p)) }));
  const openPerson = (id: string) => {
    setStatus(null);
    setOpen({ kind: "person", id });
  };

  async function closePerson(target: SalesPerson) {
    if (closing) return;
    setClosing(target.id);
    setStatus(null);
    try {
      putPerson(await updateSalesPerson(target.id, { stage: "closed" }, getAccessToken));
      setStatus({ text: `${personTitle(target)} is closed.` });
    } catch (err) {
      setStatus({ text: actionErrorText(err, "Couldn’t save that. Try again."), error: true });
    } finally {
      setClosing(null);
    }
  }

  const words = query.trim().toLowerCase();
  const found = words
    ? board.people.filter((p) => [p.name, p.org, p.email, p.link, p.notes].some((text) => text.toLowerCase().includes(words)))
    : null;

  return (
    <div className="@container flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-4">
        <div className="min-w-0 flex-1 basis-64">
          <AdminSearch
            formLabel="Search the tracker"
            inputId="sales-search"
            label="Find a person or business"
            value={query}
            onChange={setQuery}
            onSubmit={(event) => event.preventDefault()}
            maxLength={100}
          />
        </div>
        <button type="button" className={adminButtonClass("outline")} onClick={() => setOpen({ kind: "add", track: "host" })}>
          Add people
        </button>
        <button type="button" className={adminTextButtonClass} onClick={() => setOpen({ kind: "targets" })}>
          Change targets
        </button>
      </div>

      <SalesMailBar board={board} today={today} onChanged={() => setAttempt((n) => n + 1)} />

      <div role="status" className="empty:hidden">
        {status && <Notice tone={status.error ? "danger" : "info"}>{status.text}</Notice>}
      </div>

      {found ? (
        <section aria-labelledby="sales-found" className={`${adminCardClass} flex flex-col gap-2 p-4`}>
          <h2 id="sales-found" className={T.h4}>
            {found.length === 0 ? "Nobody found" : `${found.length} found`}
          </h2>
          <PeopleList people={found} logs={logs} today={today} onOpen={openPerson} showTrack />
        </section>
      ) : (
        <div className="grid items-start gap-4 @2xl:grid-cols-3">
          {SALES_TRACKS.map((track) => (
            <TrackColumn
              key={track}
              track={track}
              board={board}
              logs={logs}
              today={today}
              closing={closing}
              onOpen={openPerson}
              onClosePerson={closePerson}
              onAdd={() => setOpen({ kind: "add", track })}
            />
          ))}
        </div>
      )}

      <SalesAddSheet
        open={open?.kind === "add"}
        track={open?.kind === "add" ? open.track : "host"}
        onClose={() => setOpen(null)}
        onAdded={(people, skipped, stopped) => {
          change((b) => ({ ...b, people: [...b.people, ...people] }));
          setOpen(null);
          setStatus({
            text: [
              `${people.length} added.`,
              skipped > 0 && `${skipped} skipped: already in the tracker.`,
              stopped > 0 && `${stopped} skipped: they asked us to stop.`,
            ]
              .filter(Boolean)
              .join(" "),
          });
        }}
      />
      <SalesTargetsSheet
        open={open?.kind === "targets"}
        targets={board.targets}
        onClose={() => setOpen(null)}
        onSaved={(targets) => {
          change((b) => ({ ...b, targets }));
          setOpen(null);
          setStatus({ text: "Targets saved." });
        }}
      />
      <SalesPersonSheet
        person={person}
        log={person ? (logs.get(person.id) ?? []) : []}
        today={today}
        onClose={() => setOpen(null)}
        onPerson={putPerson}
        onLogged={(entry, next) => {
          // Gmail may have shown it already: the same entry is replaced, not added.
          change((b) => ({ ...b, log: [...b.log.filter((e) => e.id !== entry.id), entry], people: b.people.map((p) => (p.id === next.id ? next : p)) }));
        }}
        onLogRemoved={(entryId) => change((b) => ({ ...b, log: b.log.filter((entry) => entry.id !== entryId) }))}
        onSent={(next) => {
          setOpen(null);
          setStatus({ text: `Saved. ${personTitle(next)} moves to the follow-up list.` });
        }}
        onDeleted={(id) => {
          change((b) => ({ ...b, people: b.people.filter((p) => p.id !== id), log: b.log.filter((entry) => entry.personId !== id) }));
          setOpen(null);
          setStatus({ text: "Deleted." });
        }}
      />
    </div>
  );
}

function TrackColumn({
  track,
  board,
  logs,
  today,
  closing,
  onOpen,
  onClosePerson,
  onAdd,
}: {
  track: SalesTrack;
  board: SalesBoard;
  logs: Map<string, SalesLogEntry[]>;
  today: string;
  closing: string | null;
  onOpen: (id: string) => void;
  onClosePerson: (person: SalesPerson) => void;
  onAdd: () => void;
}) {
  const [all, setAll] = useState(false);
  const label = TRACK_LABELS[track];
  const target = board.targets[track];
  const people = board.people.filter((p) => p.track === track);
  const { contactedToday, due, later, won } = trackSummary(board, track, today);
  const [next, ...then] = due;
  const headingId = `sales-${track}`;
  const listId = `sales-${track}-all`;

  return (
    <section aria-labelledby={headingId} className={`${adminCardClass} flex min-w-0 flex-col gap-4 p-4`}>
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className={T.h3}>
          {label}
        </h2>
        <p className={T.bodyS}>
          {target > 0 ? `${contactedToday} of ${target} new today` : `${contactedToday} new today`}
          {target > 0 && contactedToday >= target ? ". Done!" : ""}
        </p>
        {target > 0 && (
          <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-hover">
            <div className="h-full bg-signal" style={{ width: `${Math.min(100, (contactedToday / target) * 100)}%` }} />
          </div>
        )}
      </div>

      {next ? (
        <div className="flex flex-col gap-3 rounded-control border border-foreground p-4">
          <p className={`${T.monoS} text-muted`}>Next</p>
          <div className="flex min-w-0 flex-col gap-1">
            <h3 className={`break-words ${T.h4}`}>{personTitle(next.person)}</h3>
            <p className={`break-words ${T.bodyS} text-muted`}>
              {stepText(next.step, today, next.step.why)}
            </p>
          </div>
          <button
            type="button"
            className={adminButtonClass("primary", "w-full")}
            aria-label={`${next.step.what}: ${personTitle(next.person)}`}
            disabled={closing === next.person.id}
            onClick={() => (next.step.action === "close" ? onClosePerson(next.person) : onOpen(next.person.id))}
          >
            {next.step.what}
          </button>
          {next.step.action === "close" && (
            <button type="button" className={`${adminTextButtonClass} self-start`} onClick={() => onOpen(next.person.id)}>
              Open instead
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 rounded-control bg-surface p-4">
          <p className={T.bodyS}>
            {people.length === 0
              ? "Nobody here yet."
              : later.length > 0
                ? `All caught up. Next is ${personTitle(later[0].person)}, ${dueText(later[0].step.day, today).toLowerCase()}.`
                : "All caught up."}
          </p>
          <button type="button" className={adminButtonClass("outline")} aria-label={`Add people to ${label.toLowerCase()}`} onClick={onAdd}>
            Add people
          </button>
        </div>
      )}

      {then.length > 0 && !all && (
        <div className="flex flex-col gap-1">
          <h3 className={`${T.monoS} text-muted`}>{`Then (${then.length})`}</h3>
          <ul className="flex flex-col">
            {then.slice(0, THEN_SHOWN).map((item) => (
              <PersonRow key={item.person.id} item={item} today={today} onOpen={onOpen} />
            ))}
          </ul>
        </div>
      )}

      {people.length > 0 && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-surface-border pt-2">
            <button type="button" className={`${adminTextButtonClass} -ml-1`} aria-expanded={all} aria-controls={listId} onClick={() => setAll(!all)}>
              {all ? "Show less" : `See all ${people.length} ${track === "funding" ? "for funding" : people.length === 1 ? track : label.toLowerCase()}`}
            </button>
            {won > 0 && <p className={`${T.bodyS} text-muted`}>{`${won} won`}</p>}
          </div>
          <div id={listId} hidden={!all}>
            {all && (
              <div className="flex flex-col gap-4">
                {SALES_STAGES.map((stage) => {
                  const inStage = people.filter((p) => p.stage === stage);
                  if (inStage.length === 0) return null;
                  return (
                    <div key={stage} className="flex flex-col gap-1">
                      <h3 className={`${T.monoS} text-muted`}>{`${STAGE_LABELS[stage]} (${inStage.length})`}</h3>
                      <PeopleList people={inStage} logs={logs} today={today} onOpen={onOpen} />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function PeopleList({
  people,
  logs,
  today,
  onOpen,
  showTrack = false,
}: {
  people: SalesPerson[];
  logs: Map<string, SalesLogEntry[]>;
  today: string;
  onOpen: (id: string) => void;
  showTrack?: boolean;
}) {
  const sorted = [...people].sort((a, b) => personTitle(a).localeCompare(personTitle(b)));
  return (
    <ul className="flex flex-col">
      {sorted.map((person) => (
        <PersonRow
          key={person.id}
          item={{ person, step: nextStep(person, logs.get(person.id) ?? []) }}
          today={today}
          onOpen={onOpen}
          prefix={showTrack ? `${TRACK_LABELS[person.track]} · ${STAGE_LABELS[person.stage]}` : undefined}
        />
      ))}
    </ul>
  );
}

function PersonRow({
  item: { person, step },
  today,
  onOpen,
  prefix,
}: {
  item: { person: SalesPerson; step: DueStep["step"] | null };
  today: string;
  onOpen: (id: string) => void;
  prefix?: string;
}) {
  const detail = person.doNotContact ? "Do not contact" : step ? stepText(step, today, step.what) : null;
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(person.id)}
        className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] flex-col justify-center gap-0.5 rounded-control px-2 py-2 text-left hover:bg-hover"
      >
        <span className={`w-full break-words underline underline-offset-2 ${T.bodySStrong}`}>{personTitle(person)}</span>{" "}
        {(prefix || detail) && (
          <span className={`w-full break-words ${T.tag} !font-normal text-muted`}>{[prefix, detail].filter(Boolean).join(" · ")}</span>
        )}
      </button>
    </li>
  );
}
