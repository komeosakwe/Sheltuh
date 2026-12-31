"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { dollarsToCents } from "@/components/dashboard/promo-codes/promo-code-draft";
import { Notice } from "@/components/ui/Section";
import { ApiError } from "@/lib/api/client";
import { isPersonChanged, type SalesAddressChange } from "@/lib/api/sales";
import { formatAud } from "@/lib/format";
import {
  addDays,
  columnLabel,
  columnOf,
  columnOnTrack,
  DEADLINE_DAYS,
  EVENT_SOON_DAYS,
  personValueCents,
  SALES_EMAIL_LABEL_MAX,
  SALES_EMAIL_LABELS,
  SALES_SOURCES,
  SALES_TRACKS,
  SOURCE_LABELS,
  TRACK_LABELS,
  type SalesAdmin,
  type SalesCard,
  type SalesPersonInput,
  type SalesTrack,
} from "@/lib/sales";
import { eventCategoryChoices, eventCategoryLabel } from "@/lib/types";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import { useMayRemove } from "../sales-access";
import { useTyped, type OnTyped } from "./SalesDiscard";
import SalesEmails from "./SalesEmails";
import SalesField, { fieldProps } from "./SalesField";
import SalesSelect from "./SalesSelect";
import { NeedsYou } from "./sales-parts";
import { datedText, dollarsText, isGone, linkHref, phoneHref, salesErrorText } from "./sales-text";
import { useUnsaved, type OnUnsaved } from "./useUnsaved";

const MONTH = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
const LIST = new Intl.ListFormat("en-AU", { type: "conjunction" });
const monthText = (month: string) => MONTH.format(new Date(`${month}-01T00:00:00Z`));

type Save = (person: SalesCard, changes: Partial<SalesPersonInput>) => Promise<SalesCard>;

interface Props {
  person: SalesCard;
  today: string;
  admins: readonly SalesAdmin[];
  names: ReadonlyMap<string, string>;
  /** "email": opened to add their address. */
  editing: "all" | "email" | null;
  onEditing: (editing: "all" | null) => void;
  save: Save;
  onSaid: (text: string) => void;
  onUnsaved: OnUnsaved;
  onTyped: OnTyped;
  onDelete: (person: SalesCard) => Promise<void>;
  changeAddress: (person: SalesCard, change: SalesAddressChange) => Promise<SalesCard>;
}

/** Who they are and what they're worth: only what's filled in, and a form for the rest (docs/design/sales-crm.md §7.4). */
export default function SalesDetails(props: Props) {
  const { person, today, editing, onEditing, onSaid } = props;
  const editRef = useRef<HTMLButtonElement>(null);
  const [back, setBack] = useState(0);
  // The form that had focus has gone.
  useEffect(() => {
    if (back > 0) editRef.current?.focus();
  }, [back]);
  const close = () => {
    onEditing(null);
    setBack((n) => n + 1);
  };

  return (
    <section aria-labelledby="sales-details" className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-11 items-center justify-between gap-4">
        <h3 id="sales-details" className={T.h4}>
          Details
        </h3>
        {!editing && (
          <button type="button" ref={editRef} aria-label="Edit details" className={`${adminTextButtonClass} -mr-1`} onClick={() => onEditing("all")}>
            Edit
          </button>
        )}
      </div>
      {editing ? (
        <DetailsForm
          {...props}
          startAt={editing}
          onDone={() => {
            onSaid("Saved.");
            close();
          }}
          onCancel={close}
        />
      ) : (
        <>
          <SalesEmails person={person} save={props.save} changeAddress={props.changeAddress} onSaid={onSaid} onUnsaved={props.onUnsaved} onTyped={props.onTyped} />
          <DetailsList person={person} today={today} />
        </>
      )}
    </section>
  );
}

function DetailsList({ person, today }: Pick<Props, "person" | "today">) {
  const value = personValueCents(person);
  const { expectedTickets, ticketPriceCents } = person;
  const tickets = expectedTickets === null ? "" : `${expectedTickets.toLocaleString("en-AU")} ${expectedTickets === 1 ? "ticket" : "tickets"}`;
  const price = ticketPriceCents === null ? "" : ticketPriceCents === 0 ? "free" : formatAud(ticketPriceCents);
  const event = [(person.eventType ? eventCategoryLabel(person.eventType) : undefined), person.eventMonth && monthText(person.eventMonth)].filter(Boolean).join(", ");
  const href = linkHref(person.link);
  const eventHref = linkHref(person.eventLink);
  const call = person.doNotContact ? null : phoneHref(person.phone);
  const link = "underline underline-offset-2 hover:decoration-2";
  const isHost = person.track === "host";
  const { deadline } = person;

  // Their emails are listed above, each with where it was found (SalesEmails).
  const rows: [label: string, value: ReactNode][] = [
    [
      "Phone",
      call ? (
        <a href={call} className={link}>
          {person.phone}
        </a>
      ) : (
        person.phone
      ),
    ],
    [
      "Link",
      href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={link}>
          {person.link} <span className="sr-only">(opens in a new tab)</span>
        </a>
      ) : (
        person.link
      ),
    ],
    ["Value", value !== null && dollarsText(value)],
    ["Tickets", isHost && [tickets, price].filter(Boolean).join(tickets && price !== "free" ? " at " : ", ")],
    ["Event", person.track !== "funding" && event],
    [
      person.eventOn && person.eventOn < today ? "Last event" : "Next event",
      (person.eventOn || person.eventName || person.eventLink) && (
        <>
          {[person.eventName, person.eventOn && datedText(person.eventOn, today)].filter(Boolean).join(", ")}
          {person.eventLink && (
            <span className="block">
              {eventHref ? (
                <a href={eventHref} target="_blank" rel="noopener noreferrer" className={link}>
                  {person.eventLink} <span className="sr-only">(opens in a new tab)</span>
                </a>
              ) : (
                person.eventLink
              )}
            </span>
          )}
        </>
      ),
    ],
    [
      "Deadline",
      person.track === "funding" &&
        deadline && (
          <>
            {datedText(deadline, today)}
            {deadline < today && columnOf(person) !== "applied" && person.stage !== "won" && person.stage !== "closed" && (
              <span className="block">
                <NeedsYou>Deadline passed</NeedsYou>
              </span>
            )}
          </>
        ),
    ],
    ["Source", person.source && SOURCE_LABELS[person.source]],
    ["Notes", person.notes && <span className="whitespace-pre-line">{person.notesCut ? `${person.notes}…` : person.notes}</span>],
  ];
  const filled = rows.filter(([, content]) => content);
  if (filled.length === 0) return person.email ? null : <p className={`${T.bodyS} text-muted`}>Nothing here yet.</p>;
  return (
    <dl className={`flex flex-col gap-3 ${T.bodyS}`}>
      {filled.map(([label, content]) => (
        <div key={label} className="flex gap-2">
          <dt className="w-20 shrink-0 text-muted">{label}</dt>
          <dd className="min-w-0 flex-1 [overflow-wrap:anywhere]">{content}</dd>
        </div>
      ))}
    </dl>
  );
}

const FIELDS = [
  "org",
  "name",
  "email",
  "emailLabel",
  "emailSource",
  "phone",
  "link",
  "track",
  "ownerId",
  "source",
  "eventType",
  "eventMonth",
  "eventOn",
  "eventName",
  "eventLink",
  "expectedTickets",
  "ticketPriceCents",
  "valueCents",
  "deadline",
  "notes",
  "doNotContact",
] as const satisfies readonly (keyof SalesPersonInput)[];
type Field = (typeof FIELDS)[number];
const LABELS: Record<Field, string> = {
  org: "Business",
  name: "Person’s name",
  email: "Email",
  emailLabel: "Who the main email reaches",
  emailSource: "Where we found their email",
  phone: "Phone",
  link: "Website or Instagram",
  track: "Track",
  ownerId: "Owner",
  source: "How we found them",
  eventType: "Type of event",
  eventMonth: "Event month",
  eventOn: "Next event date",
  eventName: "Event name",
  eventLink: "Event link",
  expectedTickets: "Expected tickets",
  ticketPriceCents: "Usual ticket price",
  valueCents: "Value",
  deadline: "Deadline",
  notes: "Notes",
  doNotContact: "They asked us not to contact them",
};
const MAX: Partial<Record<Field, number>> = { org: 200, name: 200, email: 320, emailLabel: SALES_EMAIL_LABEL_MAX, emailSource: 500, phone: 50, link: 500, notes: 5000, eventName: 200, eventLink: 500 };
/** Only some tracks have these. The rest are for everyone. */
const ONLY_FOR: Partial<Record<Field, readonly SalesTrack[]>> = {
  eventType: ["host", "venue", "sponsor"],
  eventMonth: ["host", "venue", "sponsor"],
  eventOn: ["host", "venue", "sponsor"],
  eventName: ["host", "venue", "sponsor"],
  eventLink: ["host", "venue", "sponsor"],
  expectedTickets: ["host"],
  ticketPriceCents: ["host"],
  valueCents: ["venue", "sponsor", "funding"],
  deadline: ["funding"],
};

const dollarsField = (cents: number | null) => (cents === null ? "" : cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2));

/** A field as it's typed or chosen. The checkbox is "yes" or "". An owner who isn't an admin any more is none. */
function asTyped(person: SalesCard, field: Field, names: ReadonlyMap<string, string>): string {
  switch (field) {
    case "ownerId":
      return person.ownerId && names.has(person.ownerId) ? person.ownerId : "";
    case "ticketPriceCents":
    case "valueCents":
      return dollarsField(person[field]);
    case "expectedTickets":
      return person.expectedTickets === null ? "" : String(person.expectedTickets);
    case "doNotContact":
      return person.doNotContact ? "yes" : "";
    default:
      return person[field] ?? "";
  }
}

/** What's typed as it's saved, or why it can't be. */
function parseField(field: Field, typed: string): { value: Partial<SalesPersonInput> } | { error: string } {
  const text = typed.trim();
  const plain = text.replaceAll(",", "");
  switch (field) {
    case "expectedTickets":
      if (!plain) return { value: { expectedTickets: null } };
      return /^\d{1,7}$/.test(plain) ? { value: { expectedTickets: Number(plain) } } : { error: "Enter a whole number, like 120." };
    case "ticketPriceCents":
    case "valueCents": {
      if (!plain) return { value: { [field]: null } };
      const cents = dollarsToCents(plain);
      return cents === null ? { error: "Enter an amount in dollars, like 50." } : { value: { [field]: cents } };
    }
    case "ownerId":
    case "deadline":
    case "eventOn":
      return { value: { [field]: text || null } };
    case "doNotContact":
      return { value: { doNotContact: text === "yes" } };
    default:
      return { value: { [field]: text } };
  }
}

/** The months to choose from: a year and a half ahead, and the one that's set. */
function monthOptions(today: string, current: string): string[] {
  const [year, month] = today.split("-").map(Number);
  const ahead = Array.from({ length: 18 }, (_, i) => new Date(Date.UTC(year, month - 1 + i, 1)).toISOString().slice(0, 7));
  return current && !ahead.includes(current) ? [current, ...ahead] : ahead;
}

/**
 * Only what's been touched is held here and sent; everything else shows, and
 * keeps, what's saved now. `was`: what a touched field said when it was first
 * touched, so a change someone else made meanwhile is seen.
 */
type Touched = Partial<Record<Field, { typed: string; was: string }>>;

function DetailsForm({ person, today, admins, names, startAt, save, onUnsaved, onTyped, onDone, onCancel, onDelete }: Omit<Props, "editing" | "onEditing" | "onSaid"> & { startAt: "all" | "email"; onDone: () => void; onCancel: () => void }) {
  const [touched, setTouched] = useState<Touched>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  /** How many saves someone else's change has stopped. */
  const [stops, setStops] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sureDelete, setSureDelete] = useState(false);
  /** The other person's changes they've been told about, or whatever a refused save has just loaded: saving again keeps theirs. */
  const [told, setTold] = useState("");
  const unsaved = useUnsaved(person, onUnsaved);
  const formRef = useRef<HTMLFormElement>(null);

  // After the drawer has put focus on its ✕, when it opens with this.
  useEffect(() => {
    const frame = requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>(startAt === "email" ? "#sales-d-email" : "input")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [startAt]);

  const now = (field: Field) => asTyped(person, field, names);
  const typed = (field: Field) => touched[field]?.typed ?? now(field);
  const track = typed("track") as SalesTrack;
  // The sales role unmarks do not contact, and deletes, only people it added (the API refuses the rest); anyone marks anyone.
  const mayRemove = useMayRemove(person);
  const shown = FIELDS.filter((field) => (ONLY_FOR[field]?.includes(track) ?? true) && (field !== "doNotContact" || mayRemove || !person.doNotContact));
  const changed = shown.filter((field) => touched[field] !== undefined && typed(field).trim() !== now(field));
  /** Changed by someone else since they were touched here. */
  const clashes = changed.filter((field) => touched[field]?.was !== now(field));
  const clash = JSON.stringify(clashes.map((field) => [field, now(field)]));
  useTyped("details", changed.length > 0, onTyped);

  // To the first field someone else changed, once what they put is here.
  const firstClash = useRef<Field | undefined>(undefined);
  useEffect(() => {
    firstClash.current = clashes[0];
  });
  useEffect(() => {
    if (stops > 0 && firstClash.current) formRef.current?.querySelector<HTMLElement>(`#sales-d-${firstClash.current}`)?.focus();
  }, [stops]);
  const stopForClash = (clash: string) => {
    setTold(clash);
    setStops((n) => n + 1);
  };
  const clashNotice = `Someone else changed ${clashes.length > 0 ? LIST.format(clashes.map((field) => LABELS[field])) : "them"} just now. Check what’s here, then save again.`;

  const set = (field: Field, value: string) => setTouched((current) => ({ ...current, [field]: { typed: value, was: current[field]?.was ?? now(field) } }));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (changed.length === 0) return onDone();
    const wrong: Record<string, string> = {};
    const changes: Partial<SalesPersonInput> = {};
    for (const field of changed) {
      const parsed = parseField(field, typed(field));
      if ("error" in parsed) wrong[field] = parsed.error;
      else Object.assign(changes, parsed.value);
    }
    if (!typed("org").trim() && !typed("name").trim() && !typed("email").trim()) wrong.org = "Enter a business, a name or an email.";
    setErrors(wrong);
    setError(null);
    if (Object.keys(wrong).length > 0) return focusFirst(wrong);
    // Not over someone else's change without having seen it.
    if (clashes.length > 0 && told !== "any" && told !== clash) return stopForClash(clash);
    setBusy(true);
    try {
      await save(person, changes);
      onDone();
    } catch (err) {
      if (unsaved("what you changed in their details wasn’t saved", err)) return;
      setBusy(false);
      // What they changed shows beside each field, once it's been loaded.
      if (isPersonChanged(err)) return stopForClash("any");
      const fields = err instanceof ApiError ? (err.fieldErrors ?? {}) : {};
      setErrors(fields);
      setTold("");
      if (Object.keys(fields).some((field) => (shown as readonly string[]).includes(field))) focusFirst(fields);
      else setError(salesErrorText(err, "Couldn’t save that. Try again."));
    }
  }
  const focusFirst = (wrong: Record<string, string>) => {
    const first = shown.find((field) => wrong[field]);
    if (first) formRef.current?.querySelector<HTMLElement>(`#sales-d-${first}`)?.focus();
  };

  async function remove() {
    if (!sureDelete) return setSureDelete(true);
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(person);
    } catch (err) {
      // The page has said it when someone else deleted them.
      if (!isGone(err) && unsaved("they weren’t deleted", err)) return;
      setError(salesErrorText(err, "Couldn’t delete them. Try again."));
      setBusy(false);
    }
  }

  const props = (field: Field) => ({ ...fieldProps(`sales-d-${field}`, errors[field]), value: typed(field), className: adminInputClass });
  const field = (name: Field, control: ReactNode, note?: ReactNode) => (
    <SalesField key={name} id={`sales-d-${name}`} label={LABELS[name]} error={errors[name]}>
      {control}
      {note}
    </SalesField>
  );
  const select = (name: Field, values: { value: string; label: string }[], note?: ReactNode) =>
    field(
      name,
      <SalesSelect {...fieldProps(`sales-d-${name}`, errors[name])} value={typed(name)} onChange={(event) => set(name, event.target.value)}>
        {values.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SalesSelect>,
      note,
    );
  const input = (name: Field, extra: { type?: string; inputMode?: "numeric" | "decimal" } = {}) =>
    field(name, <input type="text" autoComplete="off" maxLength={MAX[name]} {...extra} {...props(name)} onChange={(event) => set(name, event.target.value)} />);

  const controls: Record<Field, () => ReactNode> = {
    org: () => input("org"),
    name: () => input("name"),
    email: () => input("email", { type: "email" }),
    emailLabel: () =>
      field(
        "emailLabel",
        <>
          <input type="text" autoComplete="off" maxLength={MAX.emailLabel} list="sales-d-emailLabel-choices" placeholder="Like CEO or Bookings" {...props("emailLabel")} onChange={(event) => set("emailLabel", event.target.value)} />
          <datalist id="sales-d-emailLabel-choices">
            {SALES_EMAIL_LABELS.map((label) => (
              <option key={label} value={label} />
            ))}
          </datalist>
        </>,
      ),
    emailSource: () => input("emailSource"),
    phone: () => input("phone", { type: "tel" }),
    link: () => input("link"),
    track: () =>
      select(
        "track",
        SALES_TRACKS.map((value) => ({ value, label: TRACK_LABELS[value] })),
        track !== person.track && (
          <p className={`${T.bodyS} text-muted`}>
            {person.stage === "closed" ? `They’ll stay closed, in ${TRACK_LABELS[track]}.` : `They’ll move to ${columnLabel(track, columnOnTrack(columnOf(person), track))} in ${TRACK_LABELS[track]}.`}
          </p>
        ),
      ),
    ownerId: () =>
      select("ownerId", [
        { value: "", label: "No owner" },
        ...admins.map(({ id, name }) => ({ value: id, label: names.get(id) ?? name })),
      ]),
    source: () => select("source", [...SALES_SOURCES].map((value) => ({ value, label: SOURCE_LABELS[value] }))),
    eventType: () => select("eventType", [{ value: "", label: "Not set" }, ...eventCategoryChoices(person.eventType)]),
    eventMonth: () => select("eventMonth", [{ value: "", label: "Not set" }, ...monthOptions(today, now("eventMonth")).map((value) => ({ value, label: monthText(value) }))]),
    eventOn: () =>
      field(
        "eventOn",
        <input {...props("eventOn")} type="date" max={addDays(today, 3650)} onChange={(event) => set("eventOn", event.target.value)} />,
        <p className={`${T.bodyS} text-muted`}>{`Within ${EVENT_SOON_DAYS / 7} weeks of it, they come first in Today.`}</p>,
      ),
    eventName: () => input("eventName"),
    eventLink: () => input("eventLink"),
    expectedTickets: () => input("expectedTickets", { inputMode: "numeric" }),
    ticketPriceCents: () => (
      <div key="ticketPriceCents" className="flex flex-col gap-2">
        {field(
          "ticketPriceCents",
          <Dollars>
            <input type="text" inputMode="decimal" autoComplete="off" {...props("ticketPriceCents")} className={`${adminInputClass} pl-10`} onChange={(event) => set("ticketPriceCents", event.target.value)} />
          </Dollars>,
        )}
        <p role="status" className={`${T.bodyS} text-muted`}>
          {worthText(typed("expectedTickets"), typed("ticketPriceCents"))}
        </p>
      </div>
    ),
    valueCents: () =>
      field(
        "valueCents",
        <Dollars>
          <input type="text" inputMode="decimal" autoComplete="off" {...props("valueCents")} className={`${adminInputClass} pl-10`} onChange={(event) => set("valueCents", event.target.value)} />
        </Dollars>,
      ),
    deadline: () =>
      field(
        "deadline",
        <input {...props("deadline")} type="date" max={addDays(today, 3650)} onChange={(event) => set("deadline", event.target.value)} />,
        <p className={`${T.bodyS} text-muted`}>{`It comes up in Today ${DEADLINE_DAYS} days before.`}</p>,
      ),
    // The board has only the start of long ones: saving that would lose the rest.
    notes: () => person.notesCut ? field("notes", <textarea rows={4} disabled {...props("notes")} value="Loading their notes…" className={`${adminInputClass} resize-y`} />) : field("notes", <textarea rows={4} maxLength={MAX.notes} {...props("notes")} className={`${adminInputClass} resize-y`} onChange={(event) => set("notes", event.target.value)} />),
    doNotContact: () => (
      <label key="doNotContact" className={`flex min-h-11 cursor-pointer items-center gap-3 ${T.bodyS}`}>
        <input
          id="sales-d-doNotContact"
          type="checkbox"
          checked={typed("doNotContact") === "yes"}
          onChange={(event) => set("doNotContact", event.target.checked ? "yes" : "")}
          className="size-5 shrink-0 accent-foreground"
        />
        {LABELS.doNotContact}
      </label>
    ),
  };

  return (
    <form ref={formRef} noValidate onSubmit={submit} aria-label="Details" className="flex flex-col gap-4">
      {shown.map((name) => (
        <div key={name} className="flex flex-col gap-2">
          {controls[name]()}
          {clashes.includes(name) && <p className={T.bodyS}>{clashText(MAX[name] ? now(name) : "")}</p>}
        </div>
      ))}
      {error ? (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      ) : (
        told !== "" &&
        (told === "any" || told === clash) && (
          <Notice tone="danger" role="alert">
            {clashNotice}
          </Notice>
        )
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("outline")}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className={adminTextButtonClass} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {mayRemove && (
        <button type="button" aria-disabled={busy || undefined} className={`${adminTextButtonClass} -ml-1 self-start text-left !text-danger aria-disabled:opacity-50`} onClick={remove}>
          {sureDelete ? "Press again to delete them and their history" : "Delete"}
        </button>
      )}
    </form>
  );
}

const clashText = (theirs: string) => `Someone else changed this${theirs ? ` to “${theirs}”` : ""} just now. Save again to keep yours.`;

function Dollars({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      <span aria-hidden="true" className={`absolute inset-y-0 left-4 flex items-center ${T.bodyM} text-muted`}>
        $
      </span>
      {children}
    </div>
  );
}

/** What a host is worth to us, as it's typed: never typed itself (§7.4). */
function worthText(tickets: string, price: string): string {
  const [count, cost] = [parseField("expectedTickets", tickets), parseField("ticketPriceCents", price)];
  if (!tickets.trim() || !price.trim() || "error" in count || "error" in cost) return "Add tickets and a price to see the value.";
  const value = { track: "host" as const, valueCents: null, expectedTickets: count.value.expectedTickets ?? null, ticketPriceCents: cost.value.ticketPriceCents ?? null };
  return value.ticketPriceCents === 0 ? "Free tickets have no booking fee." : `Worth ${dollarsText(personValueCents(value) ?? 0)} to us in booking fees.`;
}
