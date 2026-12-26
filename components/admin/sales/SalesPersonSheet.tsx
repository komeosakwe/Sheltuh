"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import DashDrawer from "@/components/dashboard/ui/DashDrawer";
import { Notice } from "@/components/ui/Section";
import { useIsPhone } from "@/components/ui/useIsPhone";
import { deleteSalesLog, getSalesRecord } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  addDays,
  columnLabel,
  columnOf,
  needsYou,
  personTitle,
  placeOf,
  stepFor,
  TRACK_LABELS,
  type SalesAdmin,
  type SalesCard,
  type SalesLogKind,
  type SalesPersonInput,
  type SalesRecord,
  type SalesTask,
} from "@/lib/sales";
import { hasConversation } from "@/lib/sales-emails";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import SalesAccount from "./SalesAccount";
import SalesDetails from "./SalesDetails";
import SalesEmailWriter from "./SalesEmailWriter";
import SalesField, { fieldProps } from "./SalesField";
import SalesHistory from "./SalesHistory";
import { NeedsYou } from "./sales-parts";
import { closedText, contactName, datedText, dueText, GONE, isGone, isLate, salesErrorText, stepLine } from "./sales-text";

const FAILED = "Couldn’t save that. Try again.";

export interface SalesRecordProps {
  person: SalesCard;
  today: string;
  admins: readonly SalesAdmin[];
  names: ReadonlyMap<string, string>;
  /** Opened by a step's button: that step is ready. */
  ready: boolean;
  /** Goes up with every change, whoever's it is: their history is loaded again. */
  revision: number;
  /** What the last change did ("Saved."). The page's toast is behind the drawer. */
  said: string;
  onSaid: (text: string) => void;
  save: (person: SalesCard, changes: Partial<SalesPersonInput>) => Promise<SalesCard>;
  log: (person: SalesCard, kind: SalesLogKind, note: string) => Promise<SalesCard>;
  /** Their record as it was just loaded. */
  onLoaded: (person: SalesCard) => void;
  /** A logged entry was removed. */
  onRemoved: () => void;
  /** They've been deleted by someone else. */
  onGone: () => void;
  onMove: () => void;
  /** Something that can finish a step: true when it did, and the record is closing. */
  onStep: (before: SalesCard, after: SalesCard) => boolean;
  onDelete: (person: SalesCard) => Promise<void>;
}

/** Someone's record, over any view (docs/design/sales-crm.md §7). */
export default function SalesPersonSheet({
  person,
  gone,
  onClose,
  ...props
}: Omit<SalesRecordProps, "person"> & { person: SalesCard | undefined; gone: boolean; onClose: () => void }) {
  const owner = person && ((person.ownerId && props.names.get(person.ownerId)) || "No owner");
  return (
    <DashDrawer
      side="right"
      size="lg"
      open={person !== undefined}
      onClose={onClose}
      title={person ? personTitle(person) : ""}
      subtitle={person && [contactName(person), TRACK_LABELS[person.track], owner].filter(Boolean).join(" · ")}
    >
      {person &&
        (gone ? (
          <Notice tone="danger" role="alert">
            {GONE}
          </Notice>
        ) : (
          <PersonRecord key={person.id} person={person} {...props} />
        ))}
    </DashDrawer>
  );
}

function PersonRecord({ person, today, admins, names, ready, revision, said, onSaid, save, log, onLoaded, onRemoved, onGone, onMove, onStep, onDelete }: SalesRecordProps) {
  const { getAccessToken } = useAuth();
  const phone = useIsPhone();
  const { id } = person;
  const [record, setRecord] = useState<Pick<SalesRecord, "log" | "moves"> | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<"all" | "email" | null>(() => (ready && stepFor(person, today)?.action === "add-email" ? "email" : null));

  // The parent's callbacks change with every render; only another person or a change loads again.
  const handlers = useRef({ onLoaded, onGone });
  useEffect(() => {
    handlers.current = { onLoaded, onGone };
  });
  useEffect(() => {
    let cancelled = false;
    getSalesRecord(id, getAccessToken).then(
      (loaded) => {
        if (cancelled) return;
        setRecord(loaded);
        setRecordError(null);
        handlers.current.onLoaded(loaded.person);
      },
      (err: unknown) => {
        if (cancelled) return;
        if (isGone(err)) handlers.current.onGone();
        else setRecordError(salesErrorText(err, "Couldn’t load their history. Try again."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, revision, attempt, getAccessToken]);

  /** One change that can finish a step. Half-typed details keep the record open. */
  const finish = (after: SalesCard, text = "Saved.") => {
    onSaid(text);
    return editing === null && onStep(person, after);
  };
  const closed = person.stage === "closed" ? closedText(person, today) : "";

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className={T.h4}>
            <span className="sr-only">Stage: </span>
            {columnLabel(person.track, columnOf(person))}
          </p>
          <button type="button" className={adminButtonClass("outline", "btn-sm")} onClick={onMove}>
            Move
          </button>
        </div>
        {closed && <p className={`break-words ${T.bodyS}`}>{person.closeReason === "not_now" ? `Not now. ${closed}.` : closed}</p>}
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-10">
        <div className="flex min-w-0 flex-col gap-8">
          {person.doNotContact ? (
            <Notice tone="danger">They asked us not to contact them.</Notice>
          ) : (
            <NextBox person={person} today={today} ready={ready} save={save} log={log} finish={finish} onAddEmail={() => setEditing("email")} />
          )}
          <WhatHappened person={person} said={said} onSaid={onSaid} log={log} finish={finish} />
          <SalesHistory
            log={record?.log ?? null}
            moves={record?.moves ?? []}
            today={today}
            phone={phone}
            error={recordError}
            onRetry={() => setAttempt((n) => n + 1)}
            onRemove={async (entry) => {
              try {
                await deleteSalesLog(entry.id, getAccessToken);
              } catch (err) {
                return salesErrorText(err, "Couldn’t remove that. Try again.");
              }
              setRecord((current) => current && { ...current, log: current.log.filter((other) => other.id !== entry.id) });
              onSaid("Removed.");
              onRemoved();
              return null;
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <SalesDetails person={person} today={today} admins={admins} names={names} editing={editing} onEditing={setEditing} save={save} onSaid={onSaid} onDelete={onDelete} />
          {(person.track === "host" || person.track === "venue") && (
            <SalesAccount
              person={person}
              today={today}
              onLink={async (organiserId) => {
                try {
                  await save(person, { organiserId });
                } catch (err) {
                  return salesErrorText(err, FAILED);
                }
                onSaid(organiserId ? "Linked." : "Unlinked.");
                return null;
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

type Finish = (after: SalesCard, text?: string) => boolean;

/** What to do next: the same words as Today, with the email or a reminder in place (§7.2). */
function NextBox({
  person,
  today,
  ready,
  save,
  log,
  finish,
  onAddEmail,
}: Pick<SalesRecordProps, "person" | "today" | "ready" | "save" | "log"> & { finish: Finish; onAddEmail: () => void }) {
  // "You said to ask again now" isn't so until that day: the reason they're closed says when.
  const step = stepFor(person, today);
  const task = step && (person.stage !== "closed" || step.from <= today) ? step : null;
  const [mode, setMode] = useState<"writing" | "reminder" | null>(() => (ready && person.email && (task?.action === "write" || task?.action === "reply") ? "writing" : null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const reminder = person.nextDate !== null;
  const [closed, setClosed] = useState(0);
  /** Puts away the email or the reminder. What had focus goes with it. */
  const back = () => {
    setMode(null);
    setClosed((n) => n + 1);
  };
  useEffect(() => {
    if (closed > 0) headingRef.current?.focus();
  }, [closed]);
  const [opensWriting] = useState(mode === "writing");
  // Once the dialog has put focus on its ✕: straight to what was asked for.
  useEffect(() => {
    if (!opensWriting) return;
    const frame = requestAnimationFrame(() => headingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [opensWriting]);

  /** Saves, then says so or shows why not. True when it was saved. */
  async function run(action: () => Promise<SalesCard>, done = true): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      const after = await action();
      if (done) {
        finish(after);
        back();
      }
      return true;
    } catch (err) {
      setError(salesErrorText(err, FAILED));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const change = (changes: Partial<SalesPersonInput>) => run(() => save(person, changes));

  const write = person.email ? () => setMode("writing") : null;
  const button = task && stepButton(task, today, { write, onAddEmail, change });
  const late = task && needsYou({ person, task }, today) && isLate(task, today);

  return (
    <section aria-labelledby="sales-next" className="flex min-w-0 flex-col gap-4 rounded-card border border-foreground p-4">
      <h3 id="sales-next" ref={headingRef} tabIndex={-1} className={`outline-offset-2 ${T.monoS} text-muted`}>
        Next
      </h3>
      <div className={`flex flex-col gap-1 ${T.bodyS}`}>
        {late && (
          <p className={T.monoS}>
            <NeedsYou>{dueText(task.day, today)}</NeedsYou>
          </p>
        )}
        {reminder && person.nextDate ? (
          <p className={`break-words ${T.bodySStrong}`}>{`Reminder: ${person.nextDate === today ? "Today" : datedText(person.nextDate, today)}.${person.nextStep ? ` ${person.nextStep}` : ""}`}</p>
        ) : task ? (
          <>
            <p className={`break-words ${T.bodySStrong}`}>{task.from > today ? `${stepLine(task).split(",")[0]}, ${dueText(task.from, today)}` : stepLine(task)}</p>
            {task.why !== stepLine(task) && task.what !== "Check in" && <p className="break-words">{task.why}</p>}
          </>
        ) : (
          <p>Nothing to do next.</p>
        )}
      </div>

      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}

      {mode === "writing" && person.email ? (
        <SalesEmailWriter
          // Once they've answered it's a reply, which starts differently.
          key={String(hasConversation(person.activity))}
          person={person}
          busy={busy}
          onSource={(emailSource) => run(() => save(person, { emailSource }), false)}
          onSent={() => run(() => log(person, "email", ""))}
        />
      ) : (
        button && (
          <button type="button" disabled={busy} className={adminButtonClass("primary")} onClick={button.act}>
            {busy ? "Saving…" : button.words}
          </button>
        )
      )}

      {mode === "reminder" ? (
        <ReminderForm
          person={person}
          today={today}
          busy={busy}
          onSave={(nextDate, nextStep) => change({ nextDate, nextStep })}
          onCancel={back}
        />
      ) : (
        <div className="-my-2 -ml-1 flex flex-wrap gap-x-4 empty:hidden">
          {write && mode === null && button?.act !== write && (
            <button type="button" className={adminTextButtonClass} onClick={write}>
              Write email
            </button>
          )}
          {person.stage !== "closed" &&
            (reminder ? (
              <>
                <button type="button" aria-label="Change reminder" className={adminTextButtonClass} onClick={() => setMode("reminder")}>
                  Change
                </button>
                <button type="button" disabled={busy} aria-label="Remove reminder" className={`${adminTextButtonClass} disabled:opacity-50`} onClick={() => change({ nextDate: null, nextStep: "" })}>
                  Remove
                </button>
              </>
            ) : (
              <button type="button" className={adminTextButtonClass} onClick={() => setMode("reminder")}>
                Set a reminder
              </button>
            ))}
        </div>
      )}
    </section>
  );
}

/** The orange button for a step that's due. Null when there's no button for it: nobody to write to, or it isn't time. */
function stepButton(
  task: SalesTask,
  today: string,
  { write, onAddEmail, change }: { write: (() => void) | null; onAddEmail: () => void; change: (changes: Partial<SalesPersonInput>) => void },
): { words: string; act: () => void } | null {
  if (task.from > today) return null;
  switch (task.action) {
    case "add-email":
      return { words: task.what, act: onAddEmail };
    case "close":
      return { words: task.what, act: () => change({ ...placeOf("closed"), closeReason: "no_reply" }) };
    case "move": {
      const { to } = task;
      return to ? { words: task.what, act: () => change(placeOf(to)) } : null;
    }
    // "Open" is what the button outside says: here it's open.
    case "step":
      return write && { words: "Write email", act: write };
    case "write":
    case "reply":
      return write && { words: task.what, act: write };
  }
}

function ReminderForm({
  person,
  today,
  busy,
  onSave,
  onCancel,
}: {
  person: SalesCard;
  today: string;
  busy: boolean;
  onSave: (day: string, what: string) => void;
  onCancel: () => void;
}) {
  const [day, setDay] = useState(person.nextDate ?? "");
  const [what, setWhat] = useState(person.nextStep);
  const [error, setError] = useState<string>();
  const dayRef = useRef<HTMLInputElement>(null);
  useEffect(() => dayRef.current?.focus(), []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!(day >= today)) {
      setError("Choose today or a later date.");
      dayRef.current?.focus();
      return;
    }
    setError(undefined);
    onSave(day, what.trim());
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      <SalesField id="sales-remind" label="Remind us on" error={error}>
        <input {...fieldProps("sales-remind", error)} ref={dayRef} type="date" min={today} max={addDays(today, 3650)} value={day} onChange={(event) => setDay(event.target.value)} className={adminInputClass} />
      </SalesField>
      <SalesField id="sales-remind-what" label="To do what (optional)">
        <input {...fieldProps("sales-remind-what")} maxLength={200} value={what} autoComplete="off" onChange={(event) => setWhat(event.target.value)} className={adminInputClass} />
      </SalesField>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" disabled={busy} className={adminButtonClass("outline")}>
          {busy ? "Saving…" : "Save reminder"}
        </button>
        <button type="button" className={adminTextButtonClass} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

const HAPPENED: { kind: Exclude<SalesLogKind, "email">; words: string }[] = [
  { kind: "reply", words: "They replied" },
  { kind: "call", words: "I called" },
  { kind: "message", words: "I messaged" },
  { kind: "meeting", words: "We met" },
  { kind: "note", words: "Just a note" },
];

/** One press logs it (§7.3). Someone who asked us to stop can only write to us, or have a note made. */
function WhatHappened({ person, said, onSaid, log, finish }: Pick<SalesRecordProps, "person" | "said" | "onSaid" | "log"> & { finish: Finish }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text?: string; field?: string } | null>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const kinds = HAPPENED.filter(({ kind }) => !person.doNotContact || kind === "reply" || kind === "note");

  async function record(kind: SalesLogKind) {
    if (busy) return;
    onSaid("");
    setError(null);
    if (kind === "note" && !note.trim()) {
      setError({ field: "Write the note first." });
      noteRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const after = await log(person, kind, note.trim());
      setNote("");
      if (kind === "note") onSaid("Saved.");
      else finish(after);
    } catch (err) {
      setError({ text: salesErrorText(err, FAILED) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="sales-happened" className="flex flex-col gap-4">
      <h3 id="sales-happened" className={T.h4}>
        What happened?
      </h3>
      <SalesField id="sales-note" label="Add a note (optional)" error={error?.field}>
        <input {...fieldProps("sales-note", error?.field)} ref={noteRef} value={note} maxLength={1000} autoComplete="off" onChange={(event) => setNote(event.target.value)} className={adminInputClass} />
      </SalesField>
      <div className="flex flex-wrap gap-2">
        {kinds.map(({ kind, words }) => (
          <button
            key={kind}
            type="button"
            aria-disabled={busy || undefined}
            onClick={() => record(kind)}
            className={`inline-flex min-h-11 items-center rounded-control border border-foreground px-4 hover:bg-hover aria-disabled:opacity-50 ${T.bodySStrong}`}
          >
            {words}
          </button>
        ))}
      </div>
      {error?.text && (
        <Notice tone="danger" role="alert">
          {error.text}
        </Notice>
      )}
      <p role="status" className={`${T.bodyS} empty:hidden`}>
        {said}
      </p>
    </section>
  );
}
