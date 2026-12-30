"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Notice } from "@/components/ui/Section";
import { ApiError } from "@/lib/api/client";
import type { SalesAddressChange } from "@/lib/api/sales";
import { MAX_SALES_EMAILS, SALES_EMAIL_LABEL_MAX, SALES_EMAIL_LABELS, salesAddresses, type SalesCard, type SalesPersonInput } from "@/lib/sales";
import { AdminChip, AdminChips, adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import { useTyped, type OnTyped } from "./SalesDiscard";
import SalesField, { fieldProps } from "./SalesField";
import { EmailText } from "./sales-parts";
import { isGone, salesErrorText } from "./sales-text";
import { useUnsaved, type OnUnsaved } from "./useUnsaved";

type Field = "email" | "label" | "emailSource";
type Typed = Record<Field, string>;
/** "main", another address's id, or "new". */
type Editing = string | null;

/** Where focus goes once what had it has gone: a row's button, or "Add another email". `n` makes each move its own. */
type FocusTo = { target: string; n: number };

/**
 * Every address someone has, each with who it reaches and where it was
 * found, the main one first (docs/design/sales-crm.md §7.4). Each can be
 * changed, made the main one or removed here, and another added. Writing to
 * them still goes through the email writer, which checks the Spam Act parts.
 */
export default function SalesEmails({
  person,
  save,
  changeAddress,
  onSaid,
  onUnsaved,
  onTyped,
}: {
  person: SalesCard;
  save: (person: SalesCard, changes: Partial<SalesPersonInput>) => Promise<SalesCard>;
  changeAddress: (person: SalesCard, change: SalesAddressChange) => Promise<SalesCard>;
  onSaid: (text: string) => void;
  onUnsaved: OnUnsaved;
  onTyped: OnTyped;
}) {
  const addresses = salesAddresses(person);
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [sureRemove, setSureRemove] = useState<string | null>(null);
  const [error, setError] = useState<{ at: string; text: string } | null>(null);
  const unsaved = useUnsaved(person, onUnsaved);
  const listRef = useRef<HTMLDivElement>(null);
  const [focusTo, setFocusTo] = useState<FocusTo | null>(null);
  useEffect(() => {
    if (!focusTo) return;
    const root = listRef.current;
    const target = root?.querySelector<HTMLElement>(focusTo.target) ?? root?.querySelector<HTMLElement>("[data-sales-email-add]");
    target?.focus();
  }, [focusTo]);
  const focus = (target: string) => setFocusTo((current) => ({ target, n: (current?.n ?? 0) + 1 }));
  const rowButton = (id: string, act: string) => `[data-sales-email="${id}"] [data-act="${act}"]`;

  async function act(id: string, change: SalesAddressChange, said: string, what: string, then: string) {
    if (busy) return;
    setBusy(id);
    setError(null);
    try {
      await changeAddress(person, change);
      setSureRemove(null);
      onSaid(said);
      focus(then);
    } catch (err) {
      if (unsaved(what, err)) return;
      setError({ at: id, text: errorText(err) });
    } finally {
      setBusy(null);
    }
  }

  const close = (to: string) => {
    setEditing(null);
    focus(to);
  };
  const others = person.emails.length;
  const full = others >= MAX_SALES_EMAILS;

  return (
    <div ref={listRef} className="flex min-w-0 flex-col gap-3">
      {addresses.length > 0 && (
        <ul aria-label="Emails" className="flex flex-col gap-3">
          {addresses.map((address) => {
            const { id, main } = address;
            const name = address.label || (main ? "Main email" : "Other email");
            return (
              <li key={id} data-sales-email={id} className={`flex min-w-0 flex-col gap-1 ${T.bodyS}`}>
                {editing === id ? (
                  <AddressForm
                    heading={`Edit ${address.email}`}
                    start={{ email: address.email, label: address.label, emailSource: address.emailSource }}
                    onTyped={onTyped}
                    onCancel={() => close(rowButton(id, "edit"))}
                    onSave={async (typed) => {
                      const changes = { email: typed.email, label: typed.label, emailSource: typed.emailSource };
                      if (main) {
                        await save(person, { email: changes.email, emailLabel: changes.label, emailSource: changes.emailSource });
                      } else {
                        await changeAddress(person, { id, set: changes });
                      }
                      onSaid("Saved.");
                      close(rowButton(id, "edit"));
                    }}
                    unsaved={unsaved}
                  />
                ) : (
                  <>
                    <p className="flex flex-wrap items-baseline gap-x-2">
                      <span className={T.bodySStrong}>{name}</span>
                      {main && address.label && <span className={`${T.monoS} text-muted`}>Main</span>}
                    </p>
                    {/* Not a link: writing goes through the button that checks it (Spam Act). */}
                    <p className="min-w-0 [overflow-wrap:anywhere]">
                      <EmailText>{address.email}</EmailText>
                    </p>
                    {address.emailSource && <p className="text-muted [overflow-wrap:anywhere]">{`Found: ${address.emailSource}`}</p>}
                    <div className="-ml-1 flex flex-wrap gap-x-3">
                      <button
                        type="button"
                        data-act="edit"
                        aria-label={`Edit ${name}, ${address.email}`}
                        className={adminTextButtonClass}
                        onClick={() => {
                          setError(null);
                          setSureRemove(null);
                          setEditing(id);
                        }}
                      >
                        Edit
                      </button>
                      {!main && !person.doNotContact && (
                        <button
                          type="button"
                          data-act="main"
                          aria-label={`Make ${address.email} the main email`}
                          aria-disabled={busy !== null || undefined}
                          className={`${adminTextButtonClass} aria-disabled:opacity-50`}
                          onClick={() => act(id, { id, main: true }, `${address.email} is now the main email.`, "the main email wasn’t changed", rowButton("main", "edit"))}
                        >
                          Make main
                        </button>
                      )}
                      {!main && (
                        <button
                          type="button"
                          data-act="remove"
                          aria-label={`${sureRemove === id ? "Press again to remove" : "Remove"} ${address.email}`}
                          aria-disabled={busy !== null || undefined}
                          className={`${adminTextButtonClass} !text-danger aria-disabled:opacity-50`}
                          onClick={() => {
                            if (sureRemove !== id) return setSureRemove(id);
                            void act(id, { id, remove: true }, "Email removed.", "the email wasn’t removed", "[data-sales-email-add]");
                          }}
                        >
                          {sureRemove === id ? "Press again to remove" : "Remove"}
                        </button>
                      )}
                    </div>
                    {error?.at === id && (
                      <Notice tone="danger" role="alert">
                        {error.text}
                      </Notice>
                    )}
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editing === "new" ? (
        <AddressForm
          heading="Another email"
          start={{ email: "", label: "", emailSource: "" }}
          onTyped={onTyped}
          onCancel={() => close("[data-sales-email-add]")}
          onSave={async (typed) => {
            const after = await changeAddress(person, { add: typed });
            const added = after.emails.at(-1);
            onSaid("Email added.");
            close(added ? rowButton(added.id, "edit") : "[data-sales-email-add]");
          }}
          unsaved={unsaved}
        />
      ) : (
        person.email &&
        (full ? (
          <p className={`${T.bodyS} text-muted`}>{`They have the most other emails (${MAX_SALES_EMAILS}).`}</p>
        ) : (
          <button
            type="button"
            data-sales-email-add=""
            className={`${adminTextButtonClass} -ml-1 self-start`}
            onClick={() => {
              setError(null);
              setSureRemove(null);
              setEditing("new");
            }}
          >
            Add another email
          </button>
        ))
      )}
    </div>
  );
}

const id = (field: Field) => `sales-a-${field}`;

/** A 404 here can be the address, not the person: the server says which. */
function errorText(err: unknown): string {
  if (isGone(err) && err instanceof ApiError && err.message) return err.message;
  return salesErrorText(err, "Couldn’t save that. Try again.");
}

function AddressForm({
  heading,
  start,
  onSave,
  onCancel,
  onTyped,
  unsaved,
}: {
  heading: string;
  start: Typed;
  onSave: (typed: Typed) => Promise<void>;
  onCancel: () => void;
  onTyped: OnTyped;
  unsaved: (what: string, err: unknown) => boolean;
}) {
  const [typed, setTyped] = useState<Typed>(start);
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const changed = (Object.keys(typed) as Field[]).some((field) => typed[field].trim() !== start[field]);
  useTyped("address", changed, onTyped);

  // Into the form as it opens; its button has gone.
  useEffect(() => {
    formRef.current?.querySelector<HTMLElement>(`#${id("email")}`)?.focus();
  }, []);

  const [refused, setRefused] = useState<{ field: Field; n: number } | null>(null);
  useEffect(() => {
    if (refused) formRef.current?.querySelector<HTMLElement>(`#${id(refused.field)}`)?.focus();
  }, [refused]);
  const refuse = (wrong: Partial<Record<Field, string>>) => {
    setErrors(wrong);
    const first = (["email", "label", "emailSource"] as const).find((field) => wrong[field]);
    if (first) setRefused((current) => ({ field: first, n: (current?.n ?? 0) + 1 }));
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const email = typed.email.trim().toLowerCase();
    const wrong: Partial<Record<Field, string>> = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) wrong.email = "Enter a valid email address.";
    if ([...typed.label.trim()].length > SALES_EMAIL_LABEL_MAX) wrong.label = `Must be ${SALES_EMAIL_LABEL_MAX} characters or fewer.`;
    setError(null);
    if (Object.keys(wrong).length > 0) return refuse(wrong);
    setErrors({});
    if (!changed) return onCancel();
    setBusy(true);
    try {
      await onSave({ email, label: typed.label.trim(), emailSource: typed.emailSource.trim() });
    } catch (err) {
      if (unsaved("the email wasn’t saved", err)) return;
      setBusy(false);
      const fields = err instanceof ApiError ? (err.fieldErrors ?? {}) : {};
      const mine = { email: fields.email, label: fields.label ?? fields.emailLabel, emailSource: fields.emailSource };
      if (mine.email || mine.label || mine.emailSource) refuse(mine);
      else setError(errorText(err));
    }
  }

  const set = (field: Field, value: string) => setTyped((current) => ({ ...current, [field]: value }));
  const label = typed.label.trim();
  return (
    <form ref={formRef} noValidate onSubmit={submit} aria-label={heading} className="flex flex-col gap-4 rounded-card border border-foreground p-4">
      <SalesField id={id("email")} label="Email" error={errors.email}>
        <input
          {...fieldProps(id("email"), errors.email)}
          type="email"
          autoComplete="off"
          maxLength={320}
          value={typed.email}
          onChange={(event) => set("email", event.target.value)}
          className={adminInputClass}
        />
      </SalesField>
      <div className="flex flex-col gap-2">
        <SalesField id={id("label")} label="Who it reaches" error={errors.label}>
          <input
            {...fieldProps(id("label"), errors.label)}
            aria-describedby={[errors.label && `${id("label")}-error`, `${id("label")}-hint`].filter(Boolean).join(" ")}
            autoComplete="off"
            maxLength={SALES_EMAIL_LABEL_MAX}
            placeholder="Like CEO or Bookings"
            value={typed.label}
            onChange={(event) => set("label", event.target.value)}
            className={adminInputClass}
          />
        </SalesField>
        <p id={`${id("label")}-hint`} className={`${T.bodyS} text-muted`}>
          Type one, or choose:
        </p>
        <AdminChips label="Suggested names">
          {SALES_EMAIL_LABELS.map((suggestion) => (
            <AdminChip key={suggestion} pressed={label === suggestion} onClick={() => set("label", label === suggestion ? "" : suggestion)}>
              {suggestion}
            </AdminChip>
          ))}
        </AdminChips>
      </div>
      <SalesField id={id("emailSource")} label="Where we found it" error={errors.emailSource}>
        <input
          {...fieldProps(id("emailSource"), errors.emailSource)}
          autoComplete="off"
          maxLength={500}
          placeholder="Their website’s contact page"
          value={typed.emailSource}
          onChange={(event) => set("emailSource", event.target.value)}
          className={adminInputClass}
        />
      </SalesField>
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button type="submit" aria-disabled={busy || undefined} className={adminButtonClass("outline")}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className={adminTextButtonClass} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
