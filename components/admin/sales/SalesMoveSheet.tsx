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
import SalesField, { fieldProps } from "./SalesField";
import { addMonths, dayText, datedText, salesErrorText } from "./sales-text";

interface MoveProps {
  person: SalesCard;
  today: string;
  save: (person: SalesCard, changes: Partial<SalesPersonInput>) => Promise<SalesCard>;
  /** Saved: the sheet's job is done. `said`: what happened, in a sentence. */
  onMoved: (person: SalesCard, said: string) => void;
}

/**
 * Moving someone (docs/design/sales-crm.md §5.5): a button a stage, the same
 * from a card and from their record, with a mouse, a thumb or a keyboard.
 * Closing asks why in the same sheet.
 */
export default function SalesMoveSheet({ person, onClose, ...props }: Omit<MoveProps, "person"> & { person: SalesCard | undefined; onClose: () => void }) {
  const [closing, setClosing] = useState(false);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const name = person ? personTitle(person) : "";

  // Focus goes to the new question, so it's read before its answers.
  useEffect(() => {
    if (closing) titleRef.current?.focus();
  }, [closing]);
  const done = () => {
    setClosing(false);
    onClose();
  };
  const back = () => {
    setClosing(false);
    requestAnimationFrame(() => titleRef.current?.focus());
  };

  return (
    <Sheet open={person !== undefined} onClose={done} title={closing ? `Why are you closing ${name}?` : `Move ${name} to`} dismissLabel="Cancel" titleRef={titleRef}>
      {person &&
        (closing ? (
          <CloseForm {...props} person={person} onBack={back} />
        ) : (
          <Stages {...props} person={person} onCloseThem={() => setClosing(true)} />
        ))}
    </Sheet>
  );
}

const rowClass = `-mx-3 flex min-h-12 items-center justify-between gap-4 rounded-control px-3 py-3 text-left ${T.label}`;

function Stages({ person, save, onMoved, onCloseThem }: MoveProps & { onCloseThem: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
      onMoved(await save(person, placeOf(key)), `${personTitle(person)} moved to ${label}.`);
    } catch (err) {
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
              <button type="button" disabled={busy} onClick={() => move(key, label)} className={`${rowClass} hover:bg-hover disabled:opacity-50`}>
                {label}
              </button>
            )}
          </li>
        ))}
        <li className="mt-2 flex flex-col border-t border-surface-border pt-2">
          {now === "closed" ? (
            current("Closed")
          ) : (
            <button type="button" disabled={busy} onClick={onCloseThem} className={`${rowClass} hover:bg-hover disabled:opacity-50`}>
              <span className="flex flex-col">
                Closed <span className={`${T.bodyS} font-normal text-muted`}>We’ll ask why</span>
              </span>
            </button>
          )}
        </li>
      </ul>
    </>
  );
}

const REASONS = SALES_CLOSE_REASONS.filter((reason): reason is Exclude<SalesCloseReason, ""> => reason !== "");
const AGAIN = [1, 3, 6];

/** Why they're closed, and for "Not now", when to ask again. */
function CloseForm({ person, today, save, onMoved, onBack }: MoveProps & { onBack: () => void }) {
  const [reason, setReason] = useState<SalesCloseReason>("");
  const [askAgainOn, setAskAgainOn] = useState("");
  const [closeNote, setCloseNote] = useState("");
  const [errors, setErrors] = useState<{ reason?: string; day?: string; note?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const wrong = {
      ...(!reason && { reason: "Choose a reason." }),
      ...(reason === "not_now" && !(askAgainOn > today) && { day: "Choose a date after today." }),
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
        ...placeOf("closed"),
        closeReason: reason,
        ...(reason === "not_now" && { askAgainOn }),
        ...(reason === "other" && { closeNote: closeNote.trim() }),
      });
      onMoved(saved, reason === "not_now" ? `Marked as closed. We’ll remind you on ${datedText(askAgainOn, today)}.` : `${personTitle(person)} marked as closed.`);
    } catch (err) {
      setError(salesErrorText(err, "Couldn’t save that. Try again."));
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-4">
      <fieldset className="flex flex-col" aria-describedby={errors.reason ? "sales-reason-error" : undefined}>
        <legend className="sr-only">Reason</legend>
        {REASONS.map((value) => (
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
              {CLOSE_REASON_LABELS[value]}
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
                <div className="flex flex-wrap gap-2">
                  {AGAIN.map((months) => {
                    const day = addMonths(today, months);
                    return (
                      <button
                        key={months}
                        type="button"
                        aria-label={`In ${months} ${months === 1 ? "month" : "months"}, ${dayText(day)}`}
                        aria-pressed={askAgainOn === day}
                        onClick={() => setAskAgainOn(day)}
                        className={`inline-flex min-h-11 items-center rounded-control border border-foreground px-4 lg-fine:min-h-10 ${T.bodySStrong} ${
                          askAgainOn === day ? "bg-foreground text-background" : "hover:bg-hover"
                        }`}
                      >
                        {`${months} ${months === 1 ? "month" : "months"}`}
                      </button>
                    );
                  })}
                </div>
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
      <button type="submit" disabled={busy} className={adminButtonClass("primary", "w-full")}>
        {busy ? "Saving…" : "Mark as closed"}
      </button>
      <button type="button" className={`${adminTextButtonClass} -ml-1 self-start`} onClick={onBack}>
        Back
      </button>
    </form>
  );
}
