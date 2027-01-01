"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button, buttonClass } from "@/components/ui/Button";
import { fieldClass } from "@/components/ui/Field";
import {
  BUDGET_PLACEHOLDER,
  BUDGET_RANGES,
  ENQUIRY_ERRORS,
  ENQUIRY_LABELS,
  ENQUIRY_MAILTO,
  ENQUIRY_PREVIEW_BODY,
  ENQUIRY_PREVIEW_EMAIL,
  ENQUIRY_PREVIEW_TITLE,
  ENQUIRY_PRIVACY_LEAD,
  ENQUIRY_PRIVACY_LINK,
  ENQUIRY_SUBMIT,
} from "./marketing-content";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The fields that can have an error, in form order (focus goes to the first). */
type CheckedField = "name" | "email";
const CHECKED_FIELDS: readonly CheckedField[] = ["name", "email"];

type Errors = Partial<Record<CheckedField, string>>;

function validate(name: string, email: string): Errors {
  const errors: Errors = {};
  if (!name.trim()) errors.name = ENQUIRY_ERRORS.name;
  if (!email.trim()) errors.email = ENQUIRY_ERRORS.email;
  else if (!EMAIL_REGEX.test(email.trim())) errors.email = ENQUIRY_ERRORS.emailInvalid;
  return errors;
}

const LABEL_CLASS = "eyebrow text-muted";
const ERROR_CLASS = "text-sm text-danger error-icon";

/** A label, its control and its error line, which the control names (aria-describedby) while it shows. */
function FormRow({ id, label, error, children }: { id: string; label: string; error?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <label htmlFor={id} className={LABEL_CLASS}>
        {label}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className={ERROR_CLASS}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Each control's id, under the form's own (useId), so two forms on a page never share one. */
function fieldIds(uid: string) {
  return {
    name: `${uid}-name`,
    email: `${uid}-email`,
    organisation: `${uid}-organisation`,
    eventName: `${uid}-event-name`,
    eventDate: `${uid}-event-date`,
    budget: `${uid}-budget`,
    message: `${uid}-message`,
  };
}

function invalidProps(id: string, error: string | undefined) {
  return error ? ({ "aria-invalid": true, "aria-describedby": `${id}-error` } as const) : {};
}

/**
 * /marketing's enquiry form. A PREVIEW: it checks the name and email, then says in place (a status, announced) that
 * enquiries aren't sent yet and offers an email to support instead. Nothing leaves the browser (no API yet), and what was typed is kept.
 * Errors are listed under their fields and named by them; focus goes to the first, and the form's line says so.
 */
export default function MarketingEnquiryForm() {
  const uid = useId();
  const ids = fieldIds(uid);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [organisation, setOrganisation] = useState("");
  const [eventName, setEventName] = useState("");
  const [eventDate, setEventDate] = useState("");
  const [budget, setBudget] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [previewed, setPreviewed] = useState(false);
  const focusFirstError = useRef(false);

  useEffect(() => {
    if (!focusFirstError.current) return;
    focusFirstError.current = false;
    const first = CHECKED_FIELDS.find((field) => errors[field]);
    if (first) document.getElementById(fieldIds(uid)[first])?.focus();
  }, [errors, uid]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = validate(name, email);
    setErrors(next);
    if (Object.keys(next).length > 0) {
      focusFirstError.current = true;
      setFormError(ENQUIRY_ERRORS.fix);
      setPreviewed(false);
      return;
    }
    setFormError(null);
    setPreviewed(true);
  }

  return (
    <form onSubmit={handleSubmit} noValidate aria-label="Marketing enquiry" className="flex flex-col gap-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <FormRow id={ids.name} label={ENQUIRY_LABELS.name} error={errors.name}>
          <input
            id={ids.name}
            name="name"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            {...invalidProps(ids.name, errors.name)}
            className={fieldClass}
          />
        </FormRow>
        <FormRow id={ids.email} label={ENQUIRY_LABELS.email} error={errors.email}>
          <input
            id={ids.email}
            name="email"
            type="email"
            inputMode="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            {...invalidProps(ids.email, errors.email)}
            className={fieldClass}
          />
        </FormRow>
        <FormRow id={ids.organisation} label={ENQUIRY_LABELS.organisation}>
          <input
            id={ids.organisation}
            name="organisation"
            autoComplete="organization"
            value={organisation}
            onChange={(e) => setOrganisation(e.target.value)}
            className={fieldClass}
          />
        </FormRow>
        <FormRow id={ids.eventName} label={ENQUIRY_LABELS.eventName}>
          <input id={ids.eventName} name="eventName" value={eventName} onChange={(e) => setEventName(e.target.value)} className={fieldClass} />
        </FormRow>
        <FormRow id={ids.eventDate} label={ENQUIRY_LABELS.eventDate}>
          <input
            id={ids.eventDate}
            name="eventDate"
            type="date"
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
            className={fieldClass}
          />
        </FormRow>
        <FormRow id={ids.budget} label={ENQUIRY_LABELS.budget}>
          <select id={ids.budget} name="budget" value={budget} onChange={(e) => setBudget(e.target.value)} className={fieldClass}>
            <option value="">{BUDGET_PLACEHOLDER}</option>
            {BUDGET_RANGES.map((range) => (
              <option key={range.value} value={range.value}>
                {range.label}
              </option>
            ))}
          </select>
        </FormRow>
      </div>
      <FormRow id={ids.message} label={ENQUIRY_LABELS.message}>
        <textarea id={ids.message} name="message" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} className={fieldClass} />
      </FormRow>

      <p className="text-sm leading-5 text-muted">
        {ENQUIRY_PRIVACY_LEAD}{" "}
        <Link href="/privacy" className="text-foreground underline underline-offset-4">
          {ENQUIRY_PRIVACY_LINK}
        </Link>
        .
      </p>

      {formError && (
        <p role="alert" className={ERROR_CLASS}>
          {formError}
        </p>
      )}

      {/* Always rendered, so the preview notice is announced when it appears. */}
      <div role="status" className="empty:hidden">
        {previewed && (
          <div
            data-enquiry-preview=""
            className="flex flex-col gap-3 rounded-card border-control border-foreground bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 flex-col gap-1">
              <p className="body-m font-semibold">{ENQUIRY_PREVIEW_TITLE}</p>
              <p className="body-s text-muted">{ENQUIRY_PREVIEW_BODY}</p>
            </div>
            <a href={ENQUIRY_MAILTO} className={buttonClass("outline", "sm", "shrink-0 self-start sm:self-auto")}>
              {ENQUIRY_PREVIEW_EMAIL}
            </a>
          </div>
        )}
      </div>

      <Button type="submit" variant="solid" className="w-full sm:w-fit">
        {ENQUIRY_SUBMIT}
      </Button>
    </form>
  );
}
