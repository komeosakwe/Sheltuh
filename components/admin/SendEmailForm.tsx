"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { adminListEmailTemplates, adminPreviewEmailTemplate, adminSendEmailTemplate } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import type { AdminEmailPreview, AdminEmailTemplate, AdminEmailTemplateInput } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { SessionExpiredError } from "@/lib/auth/session-token";
import AdminSessionExpired from "./AdminSessionExpired";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PREVIEW_DELAY_MS = 400;
const SUMMARY_ID = "send-email-summary";
const inputClass = "border border-foreground bg-transparent px-3 py-2 text-foreground";

const fieldId = (key: string) => `send-email-${key.replace(".", "-")}`;
const errorMessage = (err: unknown, fallback: string) => (err instanceof Error && err.message ? err.message : fallback);

type Step = "edit" | "confirm" | "sent";

/**
 * /admin/emails/send: an admin picks a template (GET /api/admin/email-templates),
 * fills in its fields and the address, watches a live preview (debounced
 * POST …/preview, shown in a sandboxed iframe with no scripts), then confirms
 * and sends it once (POST …/send). The server builds the email; this only
 * sends the template, the address and the field values.
 */
export default function SendEmailForm() {
  const auth = useAuth();
  const getToken = auth.getAccessToken;
  const [templates, setTemplates] = useState<AdminEmailTemplate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState("");
  const [to, setTo] = useState("");
  // By field name, kept across templates (a first name carries over).
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<{ title: string; message?: string } | null>(null);
  const [preview, setPreview] = useState<AdminEmailPreview | null>(null);
  const [previewState, setPreviewState] = useState<"idle" | "loading" | "error">("idle");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>("edit");
  /** The email being confirmed: what the question names is exactly what Send sends (`body`), even if the form changed. */
  const [confirming, setConfirming] = useState<{ subject: string; to: string; body: AdminEmailTemplateInput } | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  const summaryRef = useRef<HTMLDivElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const sentRef = useRef<HTMLDivElement>(null);
  /** After the next render: focus the first field with an error (or the summary), or the To field. */
  const focusNext = useRef<"error" | "to" | null>(null);

  const template = templates?.find((t) => t.id === templateId) ?? null;

  // Each load (the first, Try again, after signing in again) is a new attempt.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    adminListEmailTemplates(getToken).then(
      ({ items }) => {
        if (cancelled) return;
        setTemplates(items);
        setTemplateId((current) => current || items[0]?.id || "");
      },
      (err: unknown) => {
        if (cancelled) return;
        if (err instanceof SessionExpiredError) setExpired(true);
        else setLoadError(errorMessage(err, "The emails couldn’t be loaded."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [attempt, getToken]);

  function load() {
    setLoadError(null);
    setAttempt((n) => n + 1);
  }

  const input = useCallback((): AdminEmailTemplateInput => {
    const fields: Record<string, string> = {};
    for (const field of template?.fields ?? []) fields[field.name] = (values[field.name] ?? "").trim();
    return { templateId, to: to.trim(), fields };
  }, [template, templateId, to, values]);

  /** What's missing or malformed, by the API's fieldErrors keys. */
  const validate = useCallback(
    (withTo: boolean): Record<string, string> => {
      // In the form's order, so focus goes to the first one on screen.
      const next: Record<string, string> = {};
      if (withTo) {
        if (!to.trim()) next.to = "Enter their email address.";
        else if (!EMAIL_REGEX.test(to.trim())) next.to = "Enter a valid email address.";
      }
      for (const field of template?.fields ?? []) {
        const value = (values[field.name] ?? "").trim();
        if (field.required && !value) next[`fields.${field.name}`] = "This field is required.";
        else if (value.length > field.maxLength) next[`fields.${field.name}`] = `Must be ${field.maxLength} characters or fewer.`;
      }
      return next;
    },
    [template, values, to],
  );

  // The live preview: once the required fields are filled, a moment after typing stops.
  // The address isn't needed (no template shows it).
  // Shown only while it matches what's filled in (a required field emptied hides it).
  const ready = template !== null && Object.keys(validate(false)).length === 0;

  useEffect(() => {
    if (!ready || step === "sent") return;
    const body = { ...input(), to: "" };
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setPreviewState("loading");
      try {
        const result = await adminPreviewEmailTemplate(body, getToken, controller.signal);
        setPreview(result);
        setPreviewState("idle");
        setPreviewError(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof SessionExpiredError) {
          setExpired(true);
          setPreviewState("idle");
          return;
        }
        setPreviewState("error");
        setPreviewError(
          err instanceof ApiError && err.fieldErrors
            ? Object.values(err.fieldErrors).join(" ")
            : errorMessage(err, "The preview couldn’t be loaded."),
        );
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ready, step, input, getToken]);

  // Focus follows the step: the question, then the result, then the To field for another.
  useEffect(() => {
    if (step === "confirm") confirmRef.current?.focus();
    if (step === "sent") sentRef.current?.focus();
    if (step === "edit" && focusNext.current === "to") {
      focusNext.current = null;
      document.getElementById(fieldId("to"))?.focus();
    }
  }, [step]);

  // After a failed review or send, once the messages are rendered: the first field with one, or the summary.
  useEffect(() => {
    if (focusNext.current !== "error") return;
    focusNext.current = null;
    const first = Object.keys(errors)[0];
    const target = first ? document.getElementById(fieldId(first)) : null;
    (target ?? summaryRef.current)?.focus();
  }, [errors, formError]);

  function showErrors(next: Record<string, string>, title: string) {
    setErrors(next);
    setFormError({ title });
    focusNext.current = "error";
  }

  function handleFailure(err: unknown, title: string) {
    if (err instanceof SessionExpiredError) {
      setExpired(true);
      return;
    }
    if (err instanceof ApiError && err.fieldErrors && Object.keys(err.fieldErrors).length > 0) {
      setStep("edit");
      showErrors(err.fieldErrors, "Fix these to send the email:");
      return;
    }
    setErrors({});
    setFormError({ title, message: errorMessage(err, "Try again.") });
    focusNext.current = "error";
  }

  /** Review: check the form, build the email once more for its subject, then ask. */
  async function handleReview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setExpired(false);
    const next = validate(true);
    if (Object.keys(next).length > 0) {
      showErrors(next, "Fix these to send the email:");
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const body = input();
      const result = await adminPreviewEmailTemplate(body, getToken);
      setPreview(result);
      setConfirming({ subject: result.subject, to: body.to, body });
      setStep("confirm");
    } catch (err) {
      handleFailure(err, "The email couldn’t be checked");
    } finally {
      setBusy(false);
    }
  }

  async function handleSend() {
    if (busy || !confirming) return;
    setExpired(false);
    setBusy(true);
    try {
      const result = await adminSendEmailTemplate(confirming.body, getToken);
      setSentTo(result.to);
      setConfirming(null);
      setStep("sent");
    } catch (err) {
      handleFailure(err, "The email wasn’t sent");
    } finally {
      setBusy(false);
    }
  }

  function sendAnother() {
    // The sender's own name stays; the recipient's details don't.
    setValues((prev): Record<string, string> => (prev.teamMemberName ? { teamMemberName: prev.teamMemberName } : {}));
    setTo("");
    setSentTo(null);
    setPreview(null);
    setStep("edit");
    focusNext.current = "to";
  }

  if (!templates) {
    if (expired) {
      return <AdminSessionExpired then="reload this page" onSignedIn={() => {
            setExpired(false);
            load();
          }} />;
    }
    if (loadError) {
      return (
        <div className="flex flex-col items-start gap-3">
          <Notice tone="danger" role="alert">
            {loadError}
          </Notice>
          <Button variant="outline" size="sm" className="min-h-11" onClick={load}>
            Try again
          </Button>
        </div>
      );
    }
    return <LoadingState text="Loading…" />;
  }

  if (step === "sent" && sentTo) {
    return (
      <div className="flex flex-col items-start gap-4">
        <div ref={sentRef} tabIndex={-1} role="status" className="outline-offset-2">
          <Notice>Sent to {sentTo}.</Notice>
        </div>
        <Button variant="outline" className="min-h-11" onClick={sendAnother}>
          Send another email
        </Button>
      </div>
    );
  }

  // Locked while the review is being checked too, so what's asked about is what was typed.
  const locked = step === "confirm" || busy;
  const listed = Object.entries(errors);
  const labelFor = (key: string) =>
    key === "to" ? "To" : key === "templateId" ? "Email" : template?.fields.find((f) => `fields.${f.name}` === key)?.label;

  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <form onSubmit={handleReview} noValidate className="flex flex-col gap-5" aria-label="Send an email">
        {formError && (
          <div
            ref={summaryRef}
            id={SUMMARY_ID}
            role="alert"
            tabIndex={-1}
            className="border-l-2 border-danger py-1 pl-4 text-sm text-foreground outline-offset-2"
          >
            <p className="font-semibold">{formError.title}</p>
            {formError.message && <p className="mt-1">{formError.message}</p>}
            {listed.length > 0 && (
              <ul className="mt-1 list-disc pl-5">
                {listed.map(([key, message]) => (
                  <li key={key}>
                    {labelFor(key) ? (
                      <a href={`#${fieldId(key)}`} className="underline underline-offset-2">
                        {labelFor(key)}: {message}
                      </a>
                    ) : (
                      message
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <fieldset className="flex flex-col gap-2" disabled={locked}>
          <legend className="eyebrow text-muted">Email</legend>
          {templates.map((t) => (
            <label key={t.id} className="flex min-h-11 items-start gap-3 border border-foreground p-3 text-sm text-foreground">
              <input
                id={fieldId(`template-${t.id}`)}
                type="radio"
                name="send-email-template"
                value={t.id}
                checked={templateId === t.id}
                onChange={() => {
                  setTemplateId(t.id);
                  setErrors({});
                  setFormError(null);
                }}
                className="mt-0.5 size-5 shrink-0 accent-accent"
              />
              <span>
                <span className="font-semibold">{t.label}</span>
                <span className="block text-muted">{t.description}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <fieldset className="flex flex-col gap-5" disabled={locked}>
          <legend className="sr-only">Details</legend>
          <div className="flex flex-col gap-1">
            <label htmlFor={fieldId("to")} className="eyebrow text-muted">
              To
            </label>
            <input
              id={fieldId("to")}
              type="email"
              autoComplete="off"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              aria-required
              aria-invalid={errors.to ? true : undefined}
              aria-describedby={errors.to ? `${fieldId("to")}-error` : undefined}
              className={inputClass}
            />
            {errors.to && (
              <p id={`${fieldId("to")}-error`} className="text-sm text-danger error-icon">
                {errors.to}
              </p>
            )}
          </div>
          {template?.fields.map((field) => {
            const key = `fields.${field.name}`;
            const id = fieldId(key);
            return (
              <div key={field.name} className="flex flex-col gap-1">
                <label htmlFor={id} className="eyebrow text-muted">
                  {field.label}
                  {field.required ? "" : " (optional)"}
                </label>
                <input
                  id={id}
                  value={values[field.name] ?? ""}
                  onChange={(e) => setValues((prev) => ({ ...prev, [field.name]: e.target.value }))}
                  maxLength={field.maxLength}
                  aria-required={field.required || undefined}
                  aria-invalid={errors[key] ? true : undefined}
                  aria-describedby={errors[key] ? `${id}-error` : undefined}
                  className={inputClass}
                />
                {errors[key] && (
                  <p id={`${id}-error`} className="text-sm text-danger error-icon">
                    {errors[key]}
                  </p>
                )}
              </div>
            );
          })}
        </fieldset>

        {expired && (
          <AdminSessionExpired
            then={locked ? "send the email" : "review the email"}
            onSignedIn={() => setExpired(false)}
          />
        )}

        {locked && confirming ? (
          <div
            ref={confirmRef}
            tabIndex={-1}
            role="group"
            aria-labelledby="send-email-confirm"
            className="flex flex-col gap-3 border-l-2 border-foreground py-1 pl-4 outline-offset-2"
          >
            <p id="send-email-confirm" className="text-sm text-foreground">
              Send &lsquo;{confirming.subject}&rsquo; to {confirming.to}?
            </p>
            <div className="flex flex-wrap gap-3">
              <Button variant="solid" busy={busy} className="min-h-11" onClick={() => void handleSend()}>
                {busy ? "Sending…" : "Send"}
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                onClick={() => {
                  if (busy) return;
                  setConfirming(null);
                  setStep("edit");
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div>
            <Button
              type="submit"
              variant="solid"
              busy={busy}
              aria-describedby={formError ? SUMMARY_ID : undefined}
              className="min-h-11 w-full sm:w-auto"
            >
              Review and send
            </Button>
          </div>
        )}
        <p role="status" className="sr-only">
          {busy ? (locked ? "Sending the email…" : "Checking the email…") : ""}
        </p>
      </form>

      <section aria-labelledby="send-email-preview-heading" className="flex flex-col gap-3">
        <h2 id="send-email-preview-heading" className="eyebrow text-muted">
          Preview
        </h2>
        {ready && preview ? (
          <>
            <p className="text-sm text-foreground">
              <span className="text-muted">Subject: </span>
              <span className="font-semibold" data-testid="send-email-subject">
                {preview.subject}
              </span>
            </p>
            <iframe
              title={`Preview of the email: ${preview.subject}`}
              sandbox=""
              srcDoc={preview.html}
              className="h-[70vh] min-h-96 w-full border border-foreground bg-white"
            />
          </>
        ) : (
          <p className="text-sm text-muted">
            {ready ? "Loading the preview…" : "Fill in the required fields to see a preview."}
          </p>
        )}
        {ready && previewState === "error" && previewError && (
          <Notice tone="danger">{previewError}</Notice>
        )}
      </section>
    </div>
  );
}
