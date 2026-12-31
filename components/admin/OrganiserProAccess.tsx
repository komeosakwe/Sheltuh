"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type FormEvent, type RefObject } from "react";
import MessageField from "@/components/messages/MessageField";
import { Button } from "@/components/ui/Button";
import { fieldClass } from "@/components/ui/Field";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { addDays, formatDayLong, isIsoDay, melbourneToday } from "@/lib/analytics-format";
import { ApiError, type GetToken } from "@/lib/api/client";
import { adminEndFreePro, adminGetHostPlan, adminGiveFreePro } from "@/lib/api/pro";
import type { AdminHostPlan, HostSubscription } from "@/lib/api/types";
import { formatEventDateKey } from "@/lib/format";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { validateMessage } from "@/lib/message-text";
import AdminSessionExpired from "./AdminSessionExpired";
import type { RecordActionLock } from "./OrganiserItem";
import { SUSPEND_REASON_MAX } from "./SuspendOrganiserDialog";
import { actionErrorText } from "./action-error";

/** The furthest ahead a last day can be, as the API has it: two years, a leap day included. */
const MAX_DAYS = 731;

type Form = "give" | "end";

/** Signing in again right here. Only one place on the page may show the form at a time (AdminSessionExpired). */
export interface ProAccessReauth {
  withForm: boolean;
  claim: () => void;
  release: () => void;
}

const dayOf = (iso: string) => formatDayLong(formatEventDateKey(iso));

/** What they pay for themselves, if anything. */
function subscriptionLine({ state, renewsAt, endsAt }: HostSubscription): string {
  switch (state) {
    case "active":
      return renewsAt ? `They pay for Pro. It renews on ${dayOf(renewsAt)}.` : "They pay for Pro.";
    case "cancelling":
      return endsAt ? `They paid for Pro and have cancelled. It ends on ${dayOf(endsAt)}.` : "They paid for Pro and have cancelled.";
    case "payment_failed":
      return "They pay for Pro, but their last payment failed.";
    case "incomplete":
      return "They started to pay for Pro but didn’t finish.";
    case "ended":
      return endsAt ? `They used to pay for Pro. It ended on ${dayOf(endsAt)}.` : "They used to pay for Pro.";
  }
}

function changeErrorText(err: unknown, fallback: string): string {
  if (err instanceof ApiError && err.body?.code === "pro_unavailable") {
    return "Free Pro access isn’t switched on in the database yet, so nothing was changed.";
  }
  return actionErrorText(err, fallback);
}

interface Props {
  organiserId: string;
  name: string;
  canGive: boolean;
  getToken: GetToken;
  /** One change to their record at a time: claimed before a change is sent. */
  lock: RecordActionLock;
  reauth: ProAccessReauth;
  /** It changed: `message` is announced by the list, which also fetches their log again, then lets go of `lock`. */
  onChanged: (message: string) => void;
}

/**
 * An organiser's Pro plan on their admin card, closed until it's opened (only
 * then is it asked for): what they have, and giving, changing or ending free
 * access. Each asks for a reason, kept on their log, and says what will happen
 * before it does. Access can only be given while they're approved
 * (`canGive`); it can be ended whatever their status.
 */
export default function OrganiserProAccess(props: Props) {
  const { name, reauth } = props;
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="flex flex-col items-start gap-3 border-t border-surface-border pt-4" data-pro-access="">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (open) reauth.release();
          setOpen(!open);
        }}
        className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold underline-offset-4 hover:underline"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`size-4 shrink-0 motion-safe:transition-transform ${open ? "rotate-90" : ""}`}
        >
          <path d="m9 5 7 7-7 7" />
        </svg>
        Pro plan <span className="sr-only">for {name}</span>
      </button>
      <div id={panelId} hidden={!open} className="w-full">
        {open && <PlanPanel {...props} />}
      </div>
    </div>
  );
}

function PlanPanel({ organiserId, name, canGive, getToken, lock, reauth, onChanged }: Props) {
  const [plan, setPlan] = useState<AdminHostPlan | null>(null);
  const [failed, setFailed] = useState<{ message: string } | "expired" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [form, setForm] = useState<Form | null>(null);
  const giveRef = useRef<HTMLButtonElement>(null);
  const endRef = useRef<HTMLButtonElement>(null);
  /** The button to go back to once a form is cancelled. */
  const back = useRef<Form | null>(null);

  const claimReauth = useEffectEvent(() => reauth.claim());

  useEffect(() => {
    let cancelled = false;
    adminGetHostPlan(organiserId, getToken).then(
      (loaded) => {
        if (!cancelled) setPlan(loaded);
      },
      (err: unknown) => {
        if (cancelled) return;
        if (err instanceof SessionExpiredError) {
          setFailed("expired");
          claimReauth();
        } else {
          setFailed({ message: actionErrorText(err, "Couldn’t load their plan.") });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [organiserId, getToken, attempt]);

  useEffect(() => {
    if (form !== null || back.current === null) return;
    (back.current === "give" ? giveRef : endRef).current?.focus();
    back.current = null;
  }, [form]);

  const retry = () => {
    setFailed(null);
    setAttempt((n) => n + 1);
  };
  if (failed === "expired") {
    return (
      <AdminSessionExpired
        then="open their plan"
        withForm={reauth.withForm}
        onSignedIn={() => {
          reauth.release();
          retry();
        }}
      />
    );
  }
  if (failed) {
    return (
      <div className="flex flex-col items-start gap-3">
        <Notice tone="danger" role="alert">
          {failed.message}
        </Notice>
        <Button
          variant="outline"
          size="sm"
          className="min-h-11"
          onClick={retry}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!plan) return <LoadingState text="Loading their plan…" />;

  const free = plan.freeAccess;
  const cancel = () => {
    back.current = form;
    reauth.release();
    setForm(null);
  };
  const done = (next: AdminHostPlan, message: string) => {
    setPlan(next);
    setForm(null);
    onChanged(message);
  };

  return (
    <div className="flex flex-col items-start gap-3">
      <div className="flex flex-col gap-1 text-sm">
        {free ? (
          <>
            <p>
              Free Pro access until <span className="font-semibold">{formatDayLong(free.until)}</span>.
            </p>
            <p className="break-words whitespace-pre-wrap text-muted">
              Given {dayOf(free.givenAt)}. Reason: {free.reason}
            </p>
          </>
        ) : (
          <p>No free Pro access.</p>
        )}
        {plan.subscription && <p>{subscriptionLine(plan.subscription)}</p>}
        {!canGive && !free && <p className="text-muted">Only an approved organiser can be given it.</p>}
      </div>

      {form === null && (canGive || free) && (
        <div className="flex flex-wrap gap-2">
          {canGive && (
            <Button ref={giveRef} variant="outline" size="sm" className="min-h-11" onClick={() => setForm("give")}>
              {free ? "Change the last day…" : "Give free Pro access…"}
            </Button>
          )}
          {free && (
            <Button ref={endRef} variant="outline" size="sm" className="min-h-11" onClick={() => setForm("end")}>
              End free Pro access…
            </Button>
          )}
        </div>
      )}
      {form === "give" && (
        <GiveForm organiserId={organiserId} name={name} plan={plan} getToken={getToken} lock={lock} reauth={reauth} onCancel={cancel} onDone={done} />
      )}
      {form === "end" && (
        <EndForm organiserId={organiserId} name={name} plan={plan} getToken={getToken} lock={lock} reauth={reauth} onCancel={cancel} onDone={done} />
      )}
    </div>
  );
}

interface FormProps {
  organiserId: string;
  name: string;
  plan: AdminHostPlan;
  getToken: GetToken;
  lock: RecordActionLock;
  reauth: ProAccessReauth;
  onCancel: () => void;
  onDone: (plan: AdminHostPlan, message: string) => void;
}

/** The session ran out as a form was sent: sign in here, with what's typed kept, then send it again. */
function Expired({
  then,
  reauth,
  submit,
  onSignedIn,
}: {
  then: string;
  reauth: ProAccessReauth;
  submit: RefObject<HTMLButtonElement | null>;
  onSignedIn: () => void;
}) {
  return (
    <AdminSessionExpired
      then={then}
      withForm={reauth.withForm}
      onSignedIn={() => {
        reauth.release();
        onSignedIn();
        submit.current?.focus();
      }}
    />
  );
}

const FORM_CLASS = "flex w-full flex-col gap-3 border-l-2 border-foreground pl-4";

function reasonProblem(reason: string): string | null {
  return validateMessage(reason, { label: "Reasons", max: SUSPEND_REASON_MAX, empty: "Enter a reason." });
}

/** Whether they're charged for Pro now: free access on top of it doesn't stop that. */
function isPaying({ subscription }: AdminHostPlan): boolean {
  return subscription?.state === "active" || subscription?.state === "payment_failed";
}

function GiveForm({ organiserId, name, plan, getToken, lock, reauth, onCancel, onDone }: FormProps) {
  const id = useId();
  const [today] = useState(() => melbourneToday());
  const last = addDays(today, MAX_DAYS);
  const [until, setUntil] = useState(plan.freeAccess?.until ?? "");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<{ until?: string; reason?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  /** This one is being sent; `waiting`: or another change to their record is. */
  const [busy, setBusy] = useState(false);
  const waiting = busy || lock.inFlight !== null;
  const submitRef = useRef<HTMLButtonElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    dateRef.current?.focus();
  }, []);

  function refuse(problems: { until?: string; reason?: string }) {
    setErrors(problems);
    (problems.until ? dateRef : reasonRef).current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting) return;
    setError(null);
    if (expired) {
      setExpired(false);
      reauth.release();
    }
    const problems = {
      until: !isIsoDay(until)
        ? "Enter the last day."
        : until < today
          ? "Choose today or later."
          : until > last
            ? "Choose a day within the next 2 years."
            : undefined,
      reason: reasonProblem(reason) ?? undefined,
    };
    if (problems.until || problems.reason) return refuse(problems);
    setErrors({});
    if (!lock.claim("proAccess")) return;
    setBusy(true);
    try {
      const next = await adminGiveFreePro(organiserId, { until, reason: reason.trim() }, getToken);
      onDone(next, `${name} has Pro free until ${formatDayLong(next.freeAccess?.until ?? until)}.`);
    } catch (err) {
      lock.release();
      setBusy(false);
      if (err instanceof SessionExpiredError) {
        setExpired(true);
        reauth.claim();
        return;
      }
      if (err instanceof ApiError && (err.fieldErrors?.until || err.fieldErrors?.reason)) refuse(err.fieldErrors);
      else setError(changeErrorText(err, "Couldn’t give free Pro access. Try again."));
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-labelledby={`${id}-title`} aria-busy={busy} className={FORM_CLASS}>
      <p id={`${id}-title`} className="text-sm font-semibold">
        {plan.freeAccess ? `Change ${name}’s last day of free Pro?` : `Give ${name} Pro for free?`}
      </p>
      {plan.freeAccess && <p className="text-sm">This replaces {formatDayLong(plan.freeAccess.until)}.</p>}
      {isPaying(plan) && <p className="text-sm">They also pay for Pro. This doesn’t stop their payments: they’d cancel those themselves.</p>}
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-until`} className="eyebrow text-muted">
          Last day
        </label>
        <input
          ref={dateRef}
          id={`${id}-until`}
          type="date"
          className={`${fieldClass} sm:w-44`}
          value={until}
          min={today}
          max={last}
          aria-invalid={errors.until ? true : undefined}
          aria-describedby={`${errors.until ? `${id}-until-error ` : ""}${id}-until-hint`}
          onChange={(e) => {
            setUntil(e.target.value);
            setErrors((now) => ({ ...now, until: undefined }));
          }}
        />
        <p id={`${id}-until-hint`} className="text-xs text-muted">
          They have Pro to the end of this day, Melbourne time.
        </p>
        {errors.until && (
          <p id={`${id}-until-error`} className="text-sm text-danger">
            {errors.until}
          </p>
        )}
      </div>
      <MessageField
        id={`${id}-reason`}
        label="Reason (kept on their log)"
        value={reason}
        onChange={(value) => {
          setReason(value);
          setErrors((now) => ({ ...now, reason: undefined }));
        }}
        error={errors.reason}
        rows={2}
        max={SUSPEND_REASON_MAX}
        inputRef={reasonRef}
      />
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {expired && <Expired then="give free Pro access" reauth={reauth} onSignedIn={() => setExpired(false)} submit={submitRef} />}
      <div className="flex flex-wrap gap-2">
        <Button ref={submitRef} type="submit" size="sm" className="min-h-11" busy={waiting}>
          {busy ? "Saving…" : plan.freeAccess ? "Change the last day" : "Give free Pro access"}
        </Button>
        <Button variant="outline" size="sm" className="min-h-11" busy={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function EndForm({ organiserId, name, plan, getToken, lock, reauth, onCancel, onDone }: FormProps) {
  const id = useId();
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);
  /** This one is being sent; `waiting`: or another change to their record is. */
  const [busy, setBusy] = useState(false);
  const waiting = busy || lock.inFlight !== null;
  const submitRef = useRef<HTMLButtonElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    reasonRef.current?.focus();
  }, []);

  function refuse(problem: string) {
    setReasonError(problem);
    reasonRef.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting) return;
    setError(null);
    if (expired) {
      setExpired(false);
      reauth.release();
    }
    const problem = reasonProblem(reason);
    if (problem) return refuse(problem);
    setReasonError(null);
    if (!lock.claim("proAccess")) return;
    setBusy(true);
    try {
      onDone(await adminEndFreePro(organiserId, reason.trim(), getToken), `Ended ${name}’s free Pro access.`);
    } catch (err) {
      lock.release();
      setBusy(false);
      if (err instanceof SessionExpiredError) {
        setExpired(true);
        reauth.claim();
        return;
      }
      if (err instanceof ApiError && err.fieldErrors?.reason) refuse(err.fieldErrors.reason);
      else setError(changeErrorText(err, "Couldn’t end their free Pro access. Try again."));
    }
  }

  return (
    <form noValidate onSubmit={submit} aria-labelledby={`${id}-title`} aria-describedby={`${id}-what`} aria-busy={busy} className={FORM_CLASS}>
      <p id={`${id}-title`} className="text-sm font-semibold">
        End {name}’s free Pro access now?
      </p>
      <p id={`${id}-what`} className="text-sm">
        {isPaying(plan)
          ? "Their free access stops straight away. They keep the Pro they pay for."
          : "Pro’s reports stop showing for them straight away. Nothing is deleted, and you can give it again."}{" "}
        They aren’t emailed.
      </p>
      <MessageField
        id={`${id}-reason`}
        label="Reason (kept on their log)"
        value={reason}
        onChange={(value) => {
          setReason(value);
          if (reasonError) setReasonError(null);
        }}
        error={reasonError}
        rows={2}
        max={SUSPEND_REASON_MAX}
        inputRef={reasonRef}
      />
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {expired && <Expired then="end free Pro access" reauth={reauth} onSignedIn={() => setExpired(false)} submit={submitRef} />}
      <div className="flex flex-wrap gap-2">
        <Button ref={submitRef} type="submit" variant="danger" size="sm" className="min-h-11" busy={waiting}>
          {busy ? "Ending…" : "End free Pro access"}
        </Button>
        <Button variant="outline" size="sm" className="min-h-11" busy={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
