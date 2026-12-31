"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import DashDrawer from "@/components/dashboard/ui/DashDrawer";
import { Notice } from "@/components/ui/Section";
import { useIsPhone } from "@/components/ui/useIsPhone";
import { deleteSalesLog, getSalesRecord, type SalesAddressChange } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  addDays,
  canScheduleEmail,
  columnLabel,
  columnOf,
  EMAIL_STEP,
  eventCycle,
  isScheduledEmail,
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
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import { useMayRemove } from "../sales-access";
import SalesAccount from "./SalesAccount";
import SalesDetails from "./SalesDetails";
import { useTyped, type OnTyped, type TypedPart } from "./SalesDiscard";
import SalesEmailWriter, { type EmailDraft } from "./SalesEmailWriter";
import SalesField, { fieldProps } from "./SalesField";
import SalesHistory from "./SalesHistory";
import SalesSchedule from "./SalesSchedule";
import { DayChoices, EventTag, StepWords } from "./sales-parts";
import { addMonths, closedText, contactName, datedText, eventText, GONE, isGone, linkHref, phoneHref, salesErrorText, shortName } from "./sales-text";
import { useUnsaved, type OnUnsaved } from "./useUnsaved";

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
  /** Something wasn't saved, and this has closed. */
  onUnsaved: OnUnsaved;
  save: (person: SalesCard, changes: Partial<SalesPersonInput>) => Promise<SalesCard>;
  /** One of their other addresses. */
  changeAddress: (person: SalesCard, change: SalesAddressChange) => Promise<SalesCard>;
  log: (person: SalesCard, kind: SalesLogKind, note: string) => Promise<SalesCard>;
  /** Their record as it was just loaded. */
  onLoaded: (person: SalesCard) => void;
  /** A logged entry was removed. */
  onRemoved: () => void;
  /** They've been deleted by someone else. */
  onGone: () => void;
  /** `why`: to change why they're closed. */
  onMove: (why?: boolean) => void;
  /** Something that can finish a step, and what to say it did. */
  onStep: (before: SalesCard, after: SalesCard, text?: string) => void;
  /** Something's half-typed here, so closing asks first. */
  onTyped: OnTyped;
  /** The email that was being written to them, kept while the page is open. */
  draftOf: (id: string) => EmailDraft | undefined;
  onDraft: (id: string, draft: EmailDraft | null) => void;
  onDelete: (person: SalesCard) => Promise<void>;
}

/** Someone's record, over any view (docs/design/sales-crm.md §7). */
export default function SalesPersonSheet({
  person,
  gone,
  onClose,
  mayClose,
  ...props
}: Omit<SalesRecordProps, "person"> & { person: SalesCard | undefined; gone: boolean; onClose: () => void; mayClose: () => boolean }) {
  const owner = person && ((person.ownerId && props.names.get(person.ownerId)) || "No owner");
  return (
    <DashDrawer
      side="right"
      size="lg"
      open={person !== undefined}
      onClose={onClose}
      mayClose={mayClose}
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

function PersonRecord({ person, today, admins, names, ready, revision, said, onSaid: onPageSaid, onUnsaved, save, changeAddress, log, onLoaded, onRemoved, onGone, onMove, onStep, onTyped, draftOf, onDraft, onDelete }: SalesRecordProps) {
  const { getAccessToken } = useAuth();
  const phone = useIsPhone();
  const { id } = person;
  const [record, setRecord] = useState<Pick<SalesRecord, "log" | "moves" | "marks"> | null>(null);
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

  /** False once it has closed: what's saved after that isn't said, or taken as saved, in whoever's record is open by then. What isn't saved, the page says. */
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);
  const onSaid = (text: string) => {
    if (isOpen.current) onPageSaid(text);
  };

  /** One change that can finish a step. Something else half-typed here keeps the record open. */
  const finish: Finish = (after, text = "Saved.", parts = []) => {
    if (isOpen.current) for (const part of [parts].flat()) onTyped(part, false);
    onSaid(text);
    onStep(person, after, text);
  };
  const closed = person.stage === "closed" ? closedText(person, today) : "";
  const cycle = eventCycle(person, today);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className={T.h4}>
            <span className="sr-only">Stage: </span>
            {columnLabel(person.track, columnOf(person))}
          </p>
          <button type="button" className={adminButtonClass("outline", "btn-sm")} onClick={() => onMove()}>
            Move
          </button>
        </div>
        {!person.doNotContact && (person.track !== "funding" || cycle.timing !== "none") && (
          <p className={`mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 ${T.bodyS}`}>
            <span className="sr-only">Their event: </span>
            <EventTag person={person} today={today} always />
            <span className="min-w-0 break-words">{eventText(cycle, today) || "Add their next event’s date in Details."}</span>
          </p>
        )}
        {person.stage === "closed" && (
          <div className="flex flex-wrap items-center gap-x-3">
            {closed && <p className={`min-w-0 break-words ${T.bodyS}`}>{person.closeReason === "not_now" ? `Not now. ${closed}.` : closed}</p>}
            <button type="button" aria-label={closed ? "Change why they’re closed" : undefined} className={`${adminTextButtonClass} -ml-1`} onClick={() => onMove(true)}>
              {closed ? "Change" : "Say why they’re closed"}
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-10">
        <div className="flex min-w-0 flex-col gap-8">
          {person.doNotContact ? (
            <Notice tone="danger">They asked us not to contact them.</Notice>
          ) : (
            <NextBox
              person={person}
              today={today}
              ready={ready}
              onUnsaved={onUnsaved}
              save={save}
              changeAddress={changeAddress}
              log={log}
              finish={finish}
              onTyped={onTyped}
              draftOf={draftOf}
              onDraft={onDraft}
              onAddEmail={() => setEditing("email")}
            />
          )}
          <WhatHappened person={person} said={said} onSaid={onSaid} onUnsaved={onUnsaved} save={save} log={log} finish={finish} onTyped={onTyped} />
          <SalesHistory
            log={record?.log ?? null}
            moves={record?.moves ?? []}
            marks={record?.marks ?? []}
            admins={admins}
            names={names}
            today={today}
            phone={phone}
            error={recordError}
            onRetry={() => setAttempt((n) => n + 1)}
            onRemove={async (entry) => {
              try {
                await deleteSalesLog(entry.id, getAccessToken);
              } catch (err) {
                if (isOpen.current) return salesErrorText(err, "Couldn’t remove that. Try again.");
                // Already gone is what was asked for.
                if (!isGone(err)) onUnsaved(person, "what you removed from their history is still there", err);
                return null;
              }
              setRecord((current) => current && { ...current, log: current.log.filter((other) => other.id !== entry.id) });
              onSaid("Removed.");
              onRemoved();
              return null;
            }}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <SalesDetails
            person={person}
            today={today}
            admins={admins}
            names={names}
            editing={editing}
            onEditing={setEditing}
            save={save}
            changeAddress={changeAddress}
            onSaid={onSaid}
            onUnsaved={onUnsaved}
            onTyped={onTyped}
            onDelete={onDelete}
          />
          {(person.track === "host" || person.track === "venue") && (
            <SalesAccount
              person={person}
              today={today}
              onLink={async (organiserId) => {
                try {
                  await save(person, { organiserId });
                } catch (err) {
                  if (isOpen.current) return salesErrorText(err, FAILED);
                  onUnsaved(person, organiserId ? "their account wasn’t linked" : "their account wasn’t unlinked", err);
                  return null;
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

/** `parts`: what was typed that this has saved. */
type Finish = (after: SalesCard, text?: string, parts?: TypedPart | readonly TypedPart[]) => void;

/** What to do next: the same words as Today, with the email or a reminder in place (§7.2). */
function NextBox({
  person,
  today,
  ready,
  onUnsaved,
  save,
  changeAddress,
  log,
  finish,
  onTyped,
  draftOf,
  onDraft,
  onAddEmail,
}: Pick<SalesRecordProps, "person" | "today" | "ready" | "onUnsaved" | "save" | "changeAddress" | "log" | "onTyped" | "draftOf" | "onDraft"> & { finish: Finish; onAddEmail: () => void }) {
  // "You said to ask again now" isn't so until that day: the reason they're closed says when.
  const step = stepFor(person, today);
  const task = step && (person.stage !== "closed" || step.from <= today) ? step : null;
  const [mode, setMode] = useState<"writing" | "reminder" | "schedule" | null>(() => (ready && person.email && (task?.action === "write" || task?.action === "reply") ? "writing" : null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unsaved = useUnsaved(person, onUnsaved);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [swapped, setSwapped] = useState(0);
  /** Swaps the buttons for the email, or the email or the reminder for the buttons. What had focus goes, so it's put on "Next". */
  const swap = (next: "writing" | null) => {
    setMode(next);
    setSwapped((n) => n + 1);
  };
  useEffect(() => {
    if (swapped > 0) headingRef.current?.focus();
  }, [swapped]);
  const [opensWriting] = useState(mode === "writing");
  // Once the dialog has put focus on its ✕: straight to what was asked for.
  useEffect(() => {
    if (!opensWriting) return;
    const frame = requestAnimationFrame(() => headingRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [opensWriting]);

  /** Saves, then says so or shows why not: here, or on the page with `what` ("the reminder wasn’t saved") once this has closed. True when it was saved. */
  async function run(
    action: () => Promise<SalesCard>,
    what: string,
    { done = true, part, text = "Saved." }: { done?: boolean; part?: TypedPart | readonly TypedPart[]; text?: string } = {},
  ): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      const after = await action();
      if (done) {
        finish(after, text, part);
        swap(null);
      }
      return true;
    } catch (err) {
      if (!unsaved(what, err)) setError(salesErrorText(err, FAILED));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const change = (changes: Partial<SalesPersonInput>, what: string, part?: TypedPart) => run(() => save(person, changes), what, { part });

  const write = person.email ? () => swap("writing") : null;
  const button = task && stepButton(person, task, today, { write, onAddEmail, change });
  const scheduled = isScheduledEmail(person);
  const reminderDue = person.nextDate !== null && person.nextDate <= today;
  const clear = () =>
    scheduled
      ? run(() => save(person, { nextDate: null, nextStep: "" }), "the email is still scheduled", { text: "Email unscheduled." })
      : change({ nextDate: null, nextStep: "" }, "the reminder is still there");
  /** The email to write on `day` instead of now: they come up in Today then. What was typed in it is kept only while the page is open. */
  const schedule = (day: string) =>
    run(() => save(person, { nextDate: day, nextStep: EMAIL_STEP }), "the email wasn’t scheduled", { part: ["reminder", "email"], text: `Email scheduled for ${datedText(day, today)}.` });

  return (
    <section aria-labelledby="sales-next" className="flex min-w-0 flex-col gap-4 rounded-card border border-foreground p-4">
      <h3 id="sales-next" ref={headingRef} tabIndex={-1} className={`outline-offset-2 font-normal ${T.monoS} text-muted`}>
        Next
      </h3>
      <div className={`flex flex-col gap-1 ${T.bodyS}`}>
        {task ? <StepWords todo={{ person, task }} today={today} /> : <p>Nothing to do next.</p>}
      </div>

      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}

      {mode === "writing" && person.email ? (
        <SalesEmailWriter
          person={person}
          today={today}
          busy={busy}
          kept={draftOf(person.id)}
          onDraft={(draft) => onDraft(person.id, draft)}
          onTyped={onTyped}
          onSource={(emailSource, to) =>
            run(() => (to.main ? save(person, { emailSource }) : changeAddress(person, { id: to.id, set: { emailSource } })), "where you found their email wasn’t saved", { done: false })
          }
          onSent={() => run(() => log(person, "email", ""), "“I’ve sent it” wasn’t saved", { part: "email" })}
          onSchedule={canScheduleEmail(person) ? schedule : undefined}
        />
      ) : (
        button && (
          <div className="flex flex-col gap-2">
            {button.href ? (
              <a href={button.href} {...(button.newTab && { target: "_blank", rel: "noopener noreferrer" })} className={adminButtonClass("primary", "w-full")}>
                {button.words}
                {button.newTab && (
                  <>
                    {" "}
                    <span className="sr-only">(opens in a new tab)</span>
                  </>
                )}
              </a>
            ) : (
              <button type="button" aria-disabled={busy || undefined} className={adminButtonClass("primary")} onClick={button.act}>
                {busy ? "Saving…" : button.words}
              </button>
            )}
            {button.href && <p className={T.bodyS}>Then press what happened below.</p>}
          </div>
        )
      )}
      {reminderDue && !scheduled && mode === null && (
        <button type="button" aria-label="Done with the reminder" aria-disabled={busy || undefined} className={adminButtonClass("outline")} onClick={clear}>
          Done
        </button>
      )}

      {mode === "schedule" ? (
        <SalesSchedule
          today={today}
          day={person.nextDate}
          busy={busy}
          hint="Nothing is sent. On that day they’ll be in Today with an email ready."
          onTyped={onTyped}
          onSave={(day) => void schedule(day)}
          onCancel={() => swap(null)}
        />
      ) : mode === "reminder" ? (
        <ReminderForm
          person={person}
          today={today}
          busy={busy}
          onTyped={onTyped}
          onSave={(nextDate, nextStep) => change({ nextDate, nextStep }, "the reminder wasn’t saved", "reminder")}
          onCancel={() => swap(null)}
        />
      ) : (
        <div className="-my-2 -ml-1 flex flex-wrap gap-x-4 empty:hidden">
          {write && mode === null && button?.act !== write && (
            <button type="button" className={adminTextButtonClass} onClick={write}>
              Write email
            </button>
          )}
          {!person.email && button?.act !== onAddEmail && (
            <button type="button" className={adminTextButtonClass} onClick={onAddEmail}>
              Add email
            </button>
          )}
          {person.stage !== "closed" &&
            (scheduled ? (
              <>
                <button type="button" aria-label="Change day for the email" className={adminTextButtonClass} onClick={() => setMode("schedule")}>
                  Change day
                </button>
                <button type="button" aria-disabled={busy || undefined} className={`${adminTextButtonClass} aria-disabled:opacity-50`} onClick={clear}>
                  Unschedule
                </button>
              </>
            ) : person.nextDate !== null ? (
              <>
                <button type="button" aria-label="Change reminder" className={adminTextButtonClass} onClick={() => setMode("reminder")}>
                  Change
                </button>
                {!reminderDue && (
                  <button type="button" aria-disabled={busy || undefined} aria-label="Remove reminder" className={`${adminTextButtonClass} aria-disabled:opacity-50`} onClick={clear}>
                    Remove
                  </button>
                )}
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

type StepButton = { words: string; act: () => void; href?: undefined; newTab?: undefined } | { words: string; act?: undefined; href: string; newTab: boolean };

/** The orange button for a step that's due. Null when it isn't time. */
function stepButton(
  person: SalesCard,
  task: SalesTask,
  today: string,
  { write, onAddEmail, change }: { write: (() => void) | null; onAddEmail: () => void; change: (changes: Partial<SalesPersonInput>, what: string) => void },
): StepButton | null {
  if (task.from > today) return null;
  switch (task.action) {
    case "close":
      return { words: task.what, act: () => change({ ...placeOf("closed"), closeReason: "no_reply" }, "they weren’t closed") };
    case "move": {
      const { to } = task;
      return to ? { words: task.what, act: () => change(placeOf(to), `they weren’t moved to ${columnLabel(person.track, to)}`) } : null;
    }
    // "Open" is what the button outside says: here it's open.
    case "step":
      return write ? { words: "Write email", act: write } : withoutEmail(person, onAddEmail);
    case "write":
    case "reply":
    case "add-email":
      return write ? { words: task.what, act: write } : withoutEmail(person, onAddEmail);
  }
}

/** Someone with no email is called, or written to wherever their link goes. */
function withoutEmail({ phone, link }: SalesCard, onAddEmail: () => void): StepButton {
  const call = phoneHref(phone);
  if (call) return { words: `Call ${phone.trim()}`, href: call, newTab: false };
  const href = linkHref(link);
  if (href) return { words: link.trim().startsWith("@") ? "Open their Instagram" : "Open their website", href, newTab: true };
  return { words: "Add email", act: onAddEmail };
}

function ReminderForm({
  person,
  today,
  busy,
  onTyped,
  onSave,
  onCancel,
}: {
  person: SalesCard;
  today: string;
  busy: boolean;
  onTyped: OnTyped;
  onSave: (day: string, what: string) => void;
  onCancel: () => void;
}) {
  const [day, setDay] = useState(person.nextDate ?? "");
  const [what, setWhat] = useState(person.nextStep);
  const [error, setError] = useState<string>();
  const dayRef = useRef<HTMLInputElement>(null);
  useEffect(() => dayRef.current?.focus(), []);
  useTyped("reminder", day !== (person.nextDate ?? "") || what !== person.nextStep, onTyped);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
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
      <DayChoices
        choices={[
          { label: "Tomorrow", spoken: "Tomorrow", day: addDays(today, 1) },
          { label: "1 week", spoken: "In 1 week", day: addDays(today, 7) },
          { label: "1 month", spoken: "In 1 month", day: addMonths(today, 1) },
        ]}
        value={day}
        onChoose={(choice) => {
          setDay(choice);
          setError(undefined);
        }}
      />
      <SalesField id="sales-remind-what" label="To do what (optional)">
        <input {...fieldProps("sales-remind-what")} maxLength={200} value={what} autoComplete="off" onChange={(event) => setWhat(event.target.value)} className={adminInputClass} />
      </SalesField>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("outline")}>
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
function WhatHappened({ person, said, onSaid, onUnsaved, save, log, finish, onTyped }: Pick<SalesRecordProps, "person" | "said" | "onSaid" | "onUnsaved" | "save" | "log" | "onTyped"> & { finish: Finish }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text?: string; field?: string } | null>(null);
  const unsaved = useUnsaved(person, onUnsaved);
  const noteRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [stopped, setStopped] = useState(0);
  // The button that did it has gone.
  useEffect(() => {
    if (stopped > 0) headingRef.current?.focus();
  }, [stopped]);
  useTyped("note", note.trim() !== "", onTyped);
  const kinds = HAPPENED.filter(({ kind }) => !person.doNotContact || kind === "reply" || kind === "note");
  // The sales role marks do not contact only people it added (the API refuses the rest).
  const mayStop = useMayRemove(person);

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
      else finish(after, "Saved.", "note");
    } catch (err) {
      const words = kinds.find((one) => one.kind === kind)?.words;
      if (!unsaved(kind === "note" ? "the note wasn’t saved" : `“${words}” wasn’t saved`, err)) setError({ text: salesErrorText(err, FAILED) });
    } finally {
      setBusy(false);
    }
  }

  /** They asked us to stop: marked first, then whatever was typed is kept as a note. The checkbox in Details undoes it. */
  async function stop() {
    if (busy) return;
    onSaid("");
    setError(null);
    setBusy(true);
    try {
      let after = await save(person, { doNotContact: true });
      setStopped((n) => n + 1);
      if (note.trim()) {
        try {
          after = await log(after, "note", note.trim());
        } catch (err) {
          if (unsaved("the note wasn’t saved, but they won’t be contacted again", err)) return;
          onSaid(`${shortName(person)} won’t be contacted again.`);
          setError({ text: salesErrorText(err, "Couldn’t save the note. Try again.") });
          return;
        }
        setNote("");
      }
      finish(after, `${shortName(person)} won’t be contacted again.`, "note");
    } catch (err) {
      if (!unsaved("“They asked us to stop” wasn’t saved and they can still be contacted", err)) setError({ text: salesErrorText(err, FAILED) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="sales-happened" className="flex flex-col gap-4">
      <h3 id="sales-happened" ref={headingRef} tabIndex={-1} className={`outline-offset-2 ${T.h4}`}>
        What happened?
      </h3>
      <SalesField id="sales-note" label="Add a note (optional)" error={error?.field}>
        <input {...fieldProps("sales-note", error?.field)} ref={noteRef} value={note} maxLength={1000} autoComplete="off" onChange={(event) => setNote(event.target.value)} className={adminInputClass} />
      </SalesField>
      <div className="flex flex-wrap gap-2">
        {[
          ...kinds.map(({ kind, words }) => ({ words, act: () => record(kind) })),
          ...(person.doNotContact || !mayStop ? [] : [{ words: "They asked us to stop", act: stop }]),
        ].map(({ words, act }) => (
          <button
            key={words}
            type="button"
            aria-disabled={busy || undefined}
            onClick={act}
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
