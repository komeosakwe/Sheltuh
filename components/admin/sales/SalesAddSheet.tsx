"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { ApiError } from "@/lib/api/client";
import { addSalesPeople, type NewSalesPerson } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import { MAX_PASTED_PEOPLE, parsePastedPeople, SALES_EMAIL_LABEL_MAX, SALES_EMAIL_LABELS, SALES_SOURCES, SALES_TRACKS, SOURCE_LABELS, TRACK_LABELS, type SalesCard, type SalesSource, type SalesTrack } from "@/lib/sales";
import { adminButtonClass, AdminChip, AdminChips, adminInputClass, T } from "../admin-ui";
import { useTyped, type OnTyped } from "./SalesDiscard";
import SalesField, { fieldProps } from "./SalesField";
import SalesSelect from "./SalesSelect";
import { chipsClass } from "./sales-parts";
import { salesErrorText } from "./sales-text";

type OnAdded = (people: SalesCard[], skipped: number, stopped: number) => void;

/** Adds one person, or a pasted list a line each (docs/design/sales-crm.md §8). */
export default function SalesAddSheet({
  open,
  track,
  onClose,
  onAdded,
  mayClose,
  onTyped,
}: {
  open: boolean;
  /** The track chosen to start with. */
  track: SalesTrack;
  onClose: () => void;
  onAdded: OnAdded;
  mayClose: () => boolean;
  onTyped: OnTyped;
}) {
  return (
    <Sheet open={open} onClose={onClose} mayClose={mayClose} title="Add people" dismissLabel="Cancel">
      <AddForm startTrack={track} onAdded={onAdded} onTyped={onTyped} />
    </Sheet>
  );
}

const TEXTS = { org: "Business", name: "Person’s name", email: "Email", emailLabel: "Who it reaches", emailSource: "Where did you find their email?" } as const;
type TextField = keyof typeof TEXTS;
const MAX: Record<TextField, number> = { org: 200, name: 200, email: 320, emailLabel: SALES_EMAIL_LABEL_MAX, emailSource: 500 };

function AddForm({ startTrack, onAdded, onTyped }: { startTrack: SalesTrack; onAdded: OnAdded; onTyped: OnTyped }) {
  const { getAccessToken } = useAuth();
  const [track, setTrack] = useState<SalesTrack>(startTrack);
  const [many, setMany] = useState(false);
  const [one, setOne] = useState<Record<TextField, string>>({ org: "", name: "", email: "", emailLabel: "", emailSource: "" });
  const [text, setText] = useState("");
  const [source, setSource] = useState<SalesSource>("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const pasted = parsePastedPeople(text);
  useTyped("add", text.trim() !== "" || Object.values(one).some((value) => value.trim() !== ""), onTyped);

  /** Under its field when it has one here, which gets focus; otherwise above the button. */
  function refuse(wrong: Record<string, string>) {
    const here = (Object.keys(TEXTS) as TextField[]).find((field) => wrong[field]);
    setErrors(here ? wrong : {});
    setError(here ? null : (Object.values(wrong)[0] ?? null));
    if (here) formRef.current?.querySelector<HTMLElement>(`#sales-new-${here}`)?.focus();
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setErrors({});
    setError(null);
    let people: NewSalesPerson[];
    if (many) {
      if (pasted.length === 0) return setError("Type or paste at least one person.");
      if (pasted.length > MAX_PASTED_PEOPLE) return setError(`Add at most ${MAX_PASTED_PEOPLE} at a time.`);
      people = pasted.map((person) => ({ ...person, track, source }));
    } else {
      const { emailSource, emailLabel, ...who } = one;
      if (!who.org.trim() && !who.name.trim() && !who.email.trim()) return refuse({ org: "Enter a business, a name or an email." });
      // Sent only when there's one: a database without other addresses can still add people.
      people = [{ ...who, track, source, ...(who.email.trim() && { emailSource }), ...(who.email.trim() && emailLabel.trim() && { emailLabel }) }];
    }
    setBusy(true);
    try {
      const added = await addSalesPeople(people, getAccessToken);
      if (added.people.length === 0 && people.length === 1) {
        setError(added.stopped > 0 ? "They asked us not to contact them, so they can’t be added." : "They’re already in sales.");
        setBusy(false);
        return;
      }
      onAdded(added.people, added.skipped, added.stopped);
    } catch (err) {
      setBusy(false);
      const fields = err instanceof ApiError ? (err.fieldErrors ?? {}) : {};
      if (!many && Object.keys(fields).length > 0) refuse(fields);
      else setError(salesErrorText(err, "Couldn’t add them. Try again."));
    }
  }

  const input = (field: TextField, type = "text", choices?: readonly string[]) => (
    <SalesField id={`sales-new-${field}`} label={TEXTS[field]} error={errors[field]}>
      {choices && (
        <datalist id={`sales-new-${field}-choices`}>
          {choices.map((choice) => (
            <option key={choice} value={choice} />
          ))}
        </datalist>
      )}
      <input
        {...fieldProps(`sales-new-${field}`, errors[field])}
        {...(choices && { list: `sales-new-${field}-choices`, placeholder: "Like CEO or Bookings" })}
        type={type}
        maxLength={MAX[field]}
        autoComplete="off"
        value={one[field]}
        onChange={(event) => setOne({ ...one, [field]: event.target.value })}
        className={adminInputClass}
      />
    </SalesField>
  );

  return (
    <form ref={formRef} noValidate onSubmit={save} className="flex flex-col gap-4">
      <Choice label="Add them to">
        {SALES_TRACKS.map((value) => (
          <AdminChip key={value} pressed={track === value} onClick={() => setTrack(value)}>
            {TRACK_LABELS[value]}
          </AdminChip>
        ))}
      </Choice>
      <Choice label="How many">
        <AdminChip pressed={!many} onClick={() => setMany(false)}>
          One person
        </AdminChip>
        <AdminChip pressed={many} onClick={() => setMany(true)}>
          Paste a list
        </AdminChip>
      </Choice>
      {many ? (
        <>
          <SalesField id="sales-paste" label="One per line: business, name, email, website">
            <textarea
              {...fieldProps("sales-paste")}
              rows={6}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Night Market, Sam Lee, sam@example.com, example.com"
              className={`${adminInputClass} resize-y`}
            />
          </SalesField>
          <p className={`${T.bodyS} text-muted`}>You can paste rows straight from a spreadsheet.</p>
        </>
      ) : (
        <>
          {input("org")}
          {input("name")}
          {input("email", "email")}
          {one.email.trim() && input("emailLabel", "text", SALES_EMAIL_LABELS)}
          {one.email.trim() && input("emailSource")}
        </>
      )}
      <SalesField id="sales-new-source" label="How did you find them?">
        <SalesSelect {...fieldProps("sales-new-source")} value={source} onChange={(event) => setSource(event.target.value as SalesSource)}>
          {SALES_SOURCES.map((value) => (
            <option key={value} value={value}>
              {SOURCE_LABELS[value]}
            </option>
          ))}
        </SalesSelect>
      </SalesField>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("primary", "w-full")}>
        {busy ? "Adding…" : many && pasted.length > 1 ? `Add ${pasted.length} people` : "Add"}
      </button>
    </form>
  );
}

/** Chips with what they're for above them, as a field has. The group's own name says it to screen readers. */
function Choice({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p aria-hidden="true" className={T.bodySStrong}>
        {label}
      </p>
      <AdminChips label={label} className={chipsClass}>
        {children}
      </AdminChips>
    </div>
  );
}
