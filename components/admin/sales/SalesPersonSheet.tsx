"use client";

import { useState, type FormEvent } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { ApiError } from "@/lib/api/client";
import { deleteSalesLog, deleteSalesPerson, logSales, updateSalesPerson } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import {
  hasGap,
  LOG_LABELS,
  nextStep,
  personTitle,
  SALES_STAGES,
  SALES_TRACKS,
  salesDay,
  STAGE_LABELS,
  TRACK_LABELS,
  type SalesLogEntry,
  type SalesLogKind,
  type SalesPerson,
  type SalesPersonInput,
  type SalesStage,
} from "@/lib/sales";
import { gmailComposeUrl, gmailSearchUrl, hasConversation, salesEmail, STOP_LINE } from "@/lib/sales-emails";
import { actionErrorText } from "../action-error";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import SalesField, { fieldProps } from "./SalesField";
import { dayText, stepText } from "./sales-text";

interface PersonProps {
  person: SalesPerson;
  /** Theirs, oldest first. */
  log: SalesLogEntry[];
  today: string;
  onPerson: (person: SalesPerson) => void;
  onLogged: (entry: SalesLogEntry, person: SalesPerson) => void;
  onLogRemoved: (entryId: string) => void;
  /** An email was marked as sent: the sheet's job is done. */
  onSent: (person: SalesPerson) => void;
  onDeleted: (personId: string) => void;
}

/** One person: write to them, say what happened, and change their details. */
export default function SalesPersonSheet({ person, onClose, ...props }: Omit<PersonProps, "person"> & { person: SalesPerson | undefined; onClose: () => void }) {
  const who = person && person.org && person.name ? `${person.name} · ` : "";
  return (
    <Sheet
      open={person !== undefined}
      onClose={onClose}
      title={person ? personTitle(person) : ""}
      subtitle={person && `${who}${TRACK_LABELS[person.track]} · ${STAGE_LABELS[person.stage]}`}
    >
      {person && <PersonBody key={person.id} person={person} {...props} />}
    </Sheet>
  );
}

const SENDER_KEY = "sheltuh-sales-sender";
function savedSender(): string {
  try {
    return localStorage.getItem(SENDER_KEY) ?? "";
  } catch {
    return "";
  }
}

function PersonBody({ person, log, today, onPerson, onLogged, onLogRemoved, onSent, onDeleted }: PersonProps) {
  const { getAccessToken } = useAuth();
  const step = nextStep(person, log);
  const [writing, setWriting] = useState(step?.action === "write" || step?.action === "reply");
  const [editing, setEditing] = useState(step?.action === "add-email");
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [sureDelete, setSureDelete] = useState(false);

  /** Runs one change at a time, saying how it went. Resolves false when it failed. */
  async function run(action: () => Promise<void>, done: string | null): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setMessage(null);
    try {
      await action();
      if (done) setMessage({ text: done });
      return true;
    } catch (err) {
      setMessage({ text: actionErrorText(err, "Couldn’t save that. Try again."), error: true });
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function record(kind: SalesLogKind) {
    if (kind === "note" && !note.trim()) {
      setMessage({ text: "Write the note first.", error: true });
      return;
    }
    await run(async () => {
      const saved = await logSales(person.id, kind, note.trim(), getAccessToken);
      onLogged(saved.entry, saved.person);
      setNote("");
      if (kind === "reply") setWriting(true);
    }, "Saved.");
  }

  return (
    <div className="flex flex-col gap-6">
      {person.doNotContact ? (
        <Notice tone="danger">They asked us not to contact them.</Notice>
      ) : (
        <p className={T.bodyM}>{step ? `Next: ${stepText(step, today, step.why)}` : "Nothing to do next."}</p>
      )}

      {!person.doNotContact &&
        (writing && person.email ? (
          <EmailWriter
            key={log.length}
            person={person}
            log={log}
            busy={busy}
            onSource={(emailSource) => run(async () => onPerson(await updateSalesPerson(person.id, { emailSource }, getAccessToken)), null)}
            onSent={() =>
              run(async () => {
                const saved = await logSales(person.id, "email", "", getAccessToken);
                onLogged(saved.entry, saved.person);
                onSent(saved.person);
              }, null)
            }
          />
        ) : (
          person.email && (
            <button type="button" className={adminButtonClass("primary")} onClick={() => setWriting(true)}>
              Write email
            </button>
          )
        ))}

      <section aria-labelledby="sales-happened" className="flex flex-col gap-3 border-t border-surface-border pt-6">
        <h3 id="sales-happened" className={T.h4}>
          Something happened?
        </h3>
        <SalesField id="sales-note" label="What was said (optional)">
          <input {...fieldProps("sales-note")} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} className={adminInputClass} />
        </SalesField>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["reply", "They replied"],
              ...(person.doNotContact ? [] : [["call", "I called"], ["message", "I messaged"], ["meeting", "We met"]]),
              ["note", "Just a note"],
            ] as [SalesLogKind, string][]
          ).map(([kind, words]) => (
            <button
              key={kind}
              type="button"
              disabled={busy}
              onClick={() => record(kind)}
              className={`inline-flex min-h-11 items-center rounded-control border border-foreground px-4 hover:bg-hover disabled:opacity-50 ${T.bodySStrong}`}
            >
              {words}
            </button>
          ))}
        </div>
        <SalesField id="sales-stage" label="Where it’s up to">
          <select
            {...fieldProps("sales-stage")}
            value={person.stage}
            disabled={busy}
            onChange={(e) => {
              const stage = e.target.value as SalesStage;
              void run(async () => onPerson(await updateSalesPerson(person.id, { stage }, getAccessToken)), "Saved.");
            }}
            className={adminInputClass}
          >
            {SALES_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {STAGE_LABELS[stage]}
              </option>
            ))}
          </select>
        </SalesField>
      </section>

      <div role="status" className="empty:hidden">
        {message && <Notice tone={message.error ? "danger" : "info"}>{message.text}</Notice>}
      </div>

      <section aria-label="Details" className="flex flex-col gap-3 border-t border-surface-border pt-2">
        <button type="button" aria-expanded={editing} className={`${adminTextButtonClass} self-start`} onClick={() => setEditing(!editing)}>
          {editing ? "Hide details" : "Edit details or set a reminder"}
        </button>
        {editing && <DetailsForm person={person} onSaved={onPerson} />}
        {!editing && person.notes && <p className={`break-words whitespace-pre-line ${T.bodyS}`}>{person.notes}</p>}
      </section>

      {log.length > 0 && (
        <section aria-labelledby="sales-history" className="flex flex-col gap-2 border-t border-surface-border pt-6">
          <h3 id="sales-history" className={T.h4}>
            History
          </h3>
          <ul className="flex flex-col">
            {[...log].reverse().map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-4">
                <p className={`min-w-0 break-words ${T.bodyS}`}>
                  {`${LOG_LABELS[entry.kind]} · ${dayText(salesDay(entry.createdAt))}`}
                  {entry.note && <span className="block text-muted">{entry.note}</span>}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`Remove: ${LOG_LABELS[entry.kind]}, ${dayText(salesDay(entry.createdAt))}`}
                  className={adminTextButtonClass}
                  onClick={() =>
                    run(async () => {
                      await deleteSalesLog(entry.id, getAccessToken);
                      onLogRemoved(entry.id);
                    }, "Removed.")
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <button
        type="button"
        disabled={busy}
        className={`${adminTextButtonClass} self-start !text-danger`}
        onClick={() => {
          if (!sureDelete) return setSureDelete(true);
          void run(async () => {
            await deleteSalesPerson(person.id, getAccessToken);
            onDeleted(person.id);
          }, null);
        }}
      >
        {sureDelete ? "Press again to delete them and their history" : "Delete"}
      </button>
    </div>
  );
}

/** The email, ready to change. Gmail opens with it filled in; nothing is sent from here. */
function EmailWriter({
  person,
  log,
  busy,
  onSource,
  onSent,
}: {
  person: SalesPerson;
  log: SalesLogEntry[];
  busy: boolean;
  onSource: (source: string) => Promise<boolean>;
  onSent: () => void;
}) {
  const history = { emails: log.filter((entry) => entry.kind === "email").length, replied: log.some((entry) => entry.kind === "reply") };
  const inThread = hasConversation(history);
  const [draft, setDraft] = useState(() => salesEmail(person, history, savedSender()));
  const [sender, setSender] = useState(savedSender);
  const [askSender] = useState(() => !savedSender());
  const [source, setSource] = useState("");
  const [askSource] = useState(!person.emailSource);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);

  async function openGmail() {
    setError(null);
    const name = sender.trim();
    if (askSource && !person.emailSource && !source.trim()) return setError("Say where you found their email first.");
    const email = name ? { ...draft, body: draft.body.replaceAll("[your name]", name) } : draft;
    if (hasGap(`${email.subject}\n${email.body}`)) return setError("Fill in or delete the parts in [brackets] first.");
    if (!/\b(stop|unsubscribe)\b/i.test(email.body)) {
      return setError(`Keep a line saying how to stop these emails, like: ${STOP_LINE}`);
    }
    // Opened before anything is awaited, or the browser blocks it as a pop-up.
    const copied = inThread ? navigator.clipboard?.writeText(email.body).then(() => true, () => false) : undefined;
    window.open(inThread ? gmailSearchUrl(person.email) : gmailComposeUrl(person.email, email), "_blank", "noopener,noreferrer");
    setDraft(email);
    setOpened(true);
    if (inThread && !(await copied)) setError("Couldn’t copy the email. Select it above and copy it yourself.");
    try {
      if (name) localStorage.setItem(SENDER_KEY, name);
    } catch {
      // Private browsing: they type it again next time.
    }
    if (askSource && !person.emailSource) await onSource(source.trim());
  }

  return (
    <section aria-label={`Email to ${person.email}`} className="flex flex-col gap-4">
      <p className={`break-words ${T.bodyS} text-muted`}>{`To ${person.email}`}</p>
      {!inThread && (
        <SalesField id="sales-subject" label="Subject">
          <input {...fieldProps("sales-subject")} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className={adminInputClass} />
        </SalesField>
      )}
      <SalesField id="sales-body" label="Email">
        <textarea
          {...fieldProps("sales-body")}
          rows={12}
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          className={`${adminInputClass} resize-y`}
        />
      </SalesField>
      {askSender && (
        <SalesField id="sales-sender" label="Your name, for the sign-off">
          <input {...fieldProps("sales-sender")} value={sender} maxLength={100} autoComplete="given-name" onChange={(e) => setSender(e.target.value)} className={adminInputClass} />
        </SalesField>
      )}
      {askSource && (
        <SalesField id="sales-source" label="Where did you find their email?">
          <input
            {...fieldProps("sales-source")}
            value={source}
            maxLength={500}
            placeholder="Their website’s contact page"
            onChange={(e) => setSource(e.target.value)}
            className={adminInputClass}
          />
        </SalesField>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {opened ? (
        <>
          <p role="status" className={T.bodyS}>
            {inThread
              ? "Your emails with them opened in a new tab. Paste this in as a reply, send it, then press the button below."
              : "Gmail opened in a new tab. Once you’ve sent it, press the button below."}
          </p>
          <button type="button" disabled={busy} className={adminButtonClass("primary")} onClick={onSent}>
            I’ve sent it
          </button>
          <button type="button" className={`${adminTextButtonClass} self-start`} onClick={openGmail}>
            Open Gmail again
          </button>
        </>
      ) : (
        <button type="button" className={adminButtonClass("primary")} onClick={openGmail}>
          {inThread ? "Copy and open Gmail" : "Open in Gmail"}
        </button>
      )}
    </section>
  );
}

function DetailsForm({ person, onSaved }: { person: SalesPerson; onSaved: (person: SalesPerson) => void }) {
  const { getAccessToken } = useAuth();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    const changes: Partial<SalesPersonInput> = {
      nextStep: text("nextStep"),
      nextDate: text("nextDate") || null,
      org: text("org"),
      name: text("name"),
      email: text("email"),
      link: text("link"),
      track: text("track") as SalesPersonInput["track"],
      emailSource: text("emailSource"),
      notes: text("notes"),
      doNotContact: data.get("doNotContact") === "on",
    };
    setBusy(true);
    setErrors({});
    setResult(null);
    try {
      onSaved(await updateSalesPerson(person.id, changes, getAccessToken));
      setResult({ text: "Saved." });
    } catch (err) {
      const fields = err instanceof ApiError ? (err.fieldErrors ?? {}) : {};
      setErrors(fields);
      setResult({ text: Object.keys(fields).length > 0 ? "Fix the highlighted fields." : actionErrorText(err, "Couldn’t save that. Try again."), error: true });
    } finally {
      setBusy(false);
    }
  }

  const input = (name: "nextStep" | "org" | "name" | "email" | "link" | "emailSource", label: string, max: number, type = "text") => (
    <SalesField id={`sales-${name}`} label={label} error={errors[name]}>
      <input {...fieldProps(`sales-${name}`, errors[name])} name={name} type={type} maxLength={max} defaultValue={person[name]} autoComplete="off" className={adminInputClass} />
    </SalesField>
  );

  return (
    <form noValidate onSubmit={save} className="flex flex-col gap-4">
      <SalesField id="sales-nextDate" label="Remind us on" error={errors.nextDate}>
        <input {...fieldProps("sales-nextDate", errors.nextDate)} name="nextDate" type="date" defaultValue={person.nextDate ?? ""} className={adminInputClass} />
      </SalesField>
      {input("nextStep", "To do what", 200)}
      {input("org", "Business", 200)}
      {input("name", "Person’s name", 200)}
      {input("email", "Email", 320, "email")}
      {input("emailSource", "Where we found their email", 500)}
      {input("link", "Website or Instagram", 500)}
      <SalesField id="sales-track" label="Column" error={errors.track}>
        <select {...fieldProps("sales-track", errors.track)} name="track" defaultValue={person.track} className={adminInputClass}>
          {SALES_TRACKS.map((track) => (
            <option key={track} value={track}>
              {TRACK_LABELS[track]}
            </option>
          ))}
        </select>
      </SalesField>
      <SalesField id="sales-notes" label="Notes" error={errors.notes}>
        <textarea {...fieldProps("sales-notes", errors.notes)} name="notes" rows={4} maxLength={5000} defaultValue={person.notes} className={`${adminInputClass} resize-y`} />
      </SalesField>
      <label className={`flex min-h-11 items-center gap-3 ${T.bodyS}`}>
        <input type="checkbox" name="doNotContact" defaultChecked={person.doNotContact} className="size-5 accent-signal" />
        They asked us not to contact them
      </label>
      <div role="status" className="empty:hidden">
        {result && <Notice tone={result.error ? "danger" : "info"}>{result.text}</Notice>}
      </div>
      <button type="submit" disabled={busy} className={adminButtonClass("outline")}>
        {busy ? "Saving…" : "Save details"}
      </button>
    </form>
  );
}
