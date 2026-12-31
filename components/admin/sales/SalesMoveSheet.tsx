"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckIcon } from "@/components/dashboard/ui/icons";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import {
  addDays,
  CLOSE_REASON_LABELS,
  columnOf,
  personTitle,
  placeOf,
  SALES_CLOSE_REASONS,
  TRACK_COLUMNS,
  type SalesCard,
  type SalesCloseReason,
  type SalesPersonInput,
} from "@/lib/sales";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import { useMayRemove } from "../sales-access";
import { useTyped, type OnTyped } from "./SalesDiscard";
import SalesField, { fieldProps } from "./SalesField";
import { DayChoices } from "./sales-parts";
import { addMonths, datedText, salesErrorText, shortName } from "./sales-text";
import { useUnsaved, type OnUnsaved } from "./useUnsaved";

interface MoveProps {
  person: SalesCard;
  today: string;
  save: (person: SalesCard, changes: Partial<SalesPersonInput>) => Promise<SalesCard>;
  /** Saved: the sheet's job is done. `said`: what happened, in a sentence. */
  onMoved: (person: SalesCard, said: string) => void;
  /** Not saved, and the sheet has closed. */
  onUnsaved: OnUnsaved;
  /** Why they're being closed is half-typed. */
  onTyped: OnTyped;
}

/**
 * Moving someone (docs/design/sales-crm.md §5.5): a button a stage, the same
 * from a card and from their record, with a mouse, a thumb or a keyboard.
 * Closing asks why in the same sheet. `why`: only that, for someone who's
 * closed already.
 */
export default function SalesMoveSheet({
  person,
  why,
  onClose,
  mayLeave,
  ...props
}: Omit<MoveProps, "person"> & {
  person: SalesCard | undefined;
  why: boolean;
  onClose: () => void;
  /** Asked before what's typed goes: false while it's being asked, and `leave` if it's to be thrown away. */
  mayLeave: (leave: () => void) => boolean;
}) {
  const [asked, setClosing] = useState(false);
  const closing = asked || why;
  const titleRef = useRef<HTMLHeadingElement>(null);
  const name = person ? personTitle(person) : "";

  // Focus goes to the new question, so it's read before its answers.
  useEffect(() => {
    if (asked) titleRef.current?.focus();
  }, [asked]);
  const done = () => {
    setClosing(false);
    onClose();
  };
  const back = () => {
    setClosing(false);
    requestAnimationFrame(() => titleRef.current?.focus());
  };

  return (
    <Sheet open={person !== undefined} onClose={done} title={!closing ? `Move ${name} to` : person?.stage === "closed" ? `Why is ${name} closed?` : `Why are you closing ${name}?`} dismissLabel="Cancel" titleRef={titleRef} mayClose={() => mayLeave(done)}>
      {person &&
        (closing ? (
          <CloseForm {...props} person={person} onBack={why ? null : () => mayLeave(back) && back()} />
        ) : (
          <Stages {...props} person={person} onCloseThem={() => setClosing(true)} />
        ))}
    </Sheet>
  );
}

const rowClass = `-mx-3 flex min-h-12 items-center justify-between gap-4 rounded-control px-3 py-3 text-left ${T.label}`;

function Stages({ person, save, onMoved, onUnsaved, onCloseThem }: Omit<MoveProps, "onTyped"> & { onCloseThem: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unsaved = useUnsaved(person, onUnsaved);
  const now = columnOf(person);
  const current = (label: string) => (
    <p className={`${rowClass} text-muted`}>
      {`${label}, now`}
      <CheckIcon className="size-5" />
    </p>
  );

  async function move(key: Parameters<typeof placeOf>[0], label: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onMoved(await save(person, placeOf(key)), `${shortName(person)} moved to ${label}.`);
    } catch (err) {
      if (unsaved(`they weren’t moved to ${label}`, err)) return;
      setError(salesErrorText(err, "Couldn’t save that. Try again."));
      setBusy(false);
    }
  }

  return (
    <>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <ul className="flex flex-col">
        {TRACK_COLUMNS[person.track].map(({ key, label }) => (
          <li key={key} className="flex flex-col">
            {key === now ? (
              current(label)
            ) : (
              <button type="button" aria-disabled={busy || undefined} onClick={() => move(key, label)} className={`${rowClass} hover:bg-hover aria-disabled:opacity-50`}>
                {label}
              </button>
            )}
          </li>
        ))}
        <li className="mt-2 flex flex-col border-t border-surface-border pt-2">
          <button type="button" aria-disabled={busy || undefined} onClick={() => !busy && onCloseThem()} className={`${rowClass} hover:bg-hover aria-disabled:opacity-50`}>
            <span className="flex flex-col">
              {now === "closed" ? "Closed, now" : "Closed"} <span className={`${T.bodyS} font-normal text-muted`}>{now === "closed" ? "Change why" : "We’ll ask why"}</span>
            </span>
            {now === "closed" && <CheckIcon className="size-5" />}
          </button>
        </li>
      </ul>
    </>
  );
}

const REASONS = SALES_CLOSE_REASONS.filter((reason): reason is Exclude<SalesCloseReason, ""> => reason !== "");
const AGAIN = [1, 3, 6];
/** Not a reason of its own: saved as "Other" with these words, and marked do not contact. */
const STOPPED = "They asked us to stop";
type Reason = SalesCloseReason | "stopped";
const reasonOf = ({ stage, closeReason, closeNote, doNotContact }: SalesCard): Reason =>
  stage !== "closed" ? "" : closeReason === "other" && closeNote === STOPPED && doNotContact ? "stopped" : closeReason;

/** Why they're closed, and for "Not now", when to ask again. For someone closed already, what was said then, to put right. */
function CloseForm({ person, today, save, onMoved, onUnsaved, onTyped, onBack }: MoveProps & { onBack: (() => void) | null }) {
  const already = person.stage === "closed";
  const [reason, setReason] = useState<Reason>(() => reasonOf(person));
  // "They asked us to stop" marks them do not contact: the sales role does that only to people it added. Kept when it's what they already are.
  const mayStop = useMayRemove(person) || reasonOf(person) === "stopped";
  const [askAgainOn, setAskAgainOn] = useState(person.askAgainOn ?? "");
  const [closeNote, setCloseNote] = useState(reason === "other" ? person.closeNote : "");
  const [errors, setErrors] = useState<{ reason?: string; day?: string; note?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const unsaved = useUnsaved(person, onUnsaved);
  const formRef = useRef<HTMLFormElement>(null);
  const saidBefore = person.closeReason === "other" ? person.closeNote : "";
  useTyped("close", reason === "other" && closeNote.trim() !== "" && closeNote.trim() !== saidBefore, onTyped);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const wrong = {
      ...(!reason && { reason: "Choose a reason." }),
      ...(reason === "not_now" && !(askAgainOn > today || (askAgainOn && askAgainOn === person.askAgainOn)) && { day: "Choose a date after today." }),
      ...(reason === "other" && !closeNote.trim() && { note: "Say what happened." }),
    };
    setErrors(wrong);
    setError(null);
    const [first] = Object.keys(wrong);
    if (first) {
      const field = { reason: `input[name="sales-reason"]`, day: "#sales-again", note: "#sales-close-note" }[first];
      if (field) formRef.current?.querySelector<HTMLElement>(field)?.focus();
      return;
    }
    setBusy(true);
    try {
      const saved = await save(person, {
        ...(!already && placeOf("closed")),
        closeReason: reason === "stopped" ? "other" : reason,
        ...(reason === "not_now" && { askAgainOn }),
        ...(reason === "other" && { closeNote: closeNote.trim() }),
        ...(reason === "stopped" && { closeNote: STOPPED, doNotContact: true }),
      });
      const closed = already ? "Saved." : reason === "not_now" ? "Marked as closed." : `${shortName(person)} marked as closed.`;
      onMoved(saved, reason === "not_now" ? `${closed} We’ll remind you on ${datedText(askAgainOn, today)}.` : reason === "stopped" ? `${closed} We won’t contact them again.` : closed);
    } catch (err) {
      const what = already ? "why they’re closed wasn’t saved" : "they weren’t closed";
      if (unsaved(reason === "stopped" ? `${what} and they can still be contacted` : what, err)) return;
      setError(salesErrorText(err, "Couldn’t save that. Try again."));
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4">
      <fieldset className="flex flex-col" aria-describedby={errors.reason ? "sales-reason-error" : undefined}>
        <legend className="sr-only">Reason</legend>
        {[...REASONS, ...(mayStop ? (["stopped"] as const) : [])].map((value) => (
          <div key={value} className="flex flex-col">
            <label className={`flex min-h-12 cursor-pointer items-center gap-3 ${T.bodyM}`}>
              <input
                type="radio"
                name="sales-reason"
                value={value}
                checked={reason === value}
                onChange={() => {
                  setReason(value);
                  setErrors({});
                }}
                className="size-5 accent-foreground"
              />
              {value === "stopped" ? STOPPED : CLOSE_REASON_LABELS[value]}
            </label>
            {value === "not_now" && reason === "not_now" && (
              <div className="flex flex-col gap-3 pt-1 pb-3 pl-8">
                <SalesField id="sales-again" label="Ask again on" error={errors.day}>
                  <input
                    {...fieldProps("sales-again", errors.day)}
                    type="date"
                    required
                    min={addDays(today, 1)}
                    value={askAgainOn}
                    onChange={(event) => setAskAgainOn(event.target.value)}
                    className={adminInputClass}
                  />
                </SalesField>
                <DayChoices
                  choices={AGAIN.map((months) => {
                    const label = `${months} ${months === 1 ? "month" : "months"}`;
                    return { label, spoken: `In ${label}`, day: addMonths(today, months) };
                  })}
                  value={askAgainOn}
                  onChoose={setAskAgainOn}
                />
              </div>
            )}
            {value === "other" && reason === "other" && (
              <div className="pt-1 pb-3 pl-8">
                <SalesField id="sales-close-note" label="What happened?" error={errors.note}>
                  <input
                    {...fieldProps("sales-close-note", errors.note)}
                    required
                    maxLength={200}
                    value={closeNote}
                    onChange={(event) => setCloseNote(event.target.value)}
                    className={adminInputClass}
                  />
                </SalesField>
              </div>
            )}
          </div>
        ))}
        {errors.reason && (
          <p id="sales-reason-error" role="alert" className="text-sm text-danger error-icon">
            {errors.reason}
          </p>
        )}
      </fieldset>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("primary", "w-full")}>
        {busy ? "Saving…" : already ? "Save" : "Mark as closed"}
      </button>
      {onBack && (
        <button type="button" className={`${adminTextButtonClass} -ml-1 self-start`} onClick={onBack}>
          Back
        </button>
      )}
    </form>
  );
}
