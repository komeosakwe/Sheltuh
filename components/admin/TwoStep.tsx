"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import AuthField, { useFocusAfterRender } from "@/components/auth/AuthField";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import {
  removeTwoStep,
  startTwoStepSetup,
  TwoStepError,
  twoStepMessage,
  verifyTwoStepCode,
  type TwoStepFailure,
  type TwoStepSetup as SetupDetails,
} from "@/lib/auth/two-step";
import { TWO_STEP_CODE_LENGTH, twoStepCodeDigits } from "@/lib/two-step";
import { adminButtonClass, adminCardClass, adminTextButtonClass, T } from "./admin-ui";
import CampaignQr from "./CampaignQr";

/**
 * Two-step sign-in's forms for an admin (lib/auth/two-step.ts): setting up an authenticator app
 * (TwoStepSetup), entering a code to carry on (TwoStepPrompt) and turning it off (TwoStepRemove). Shared by
 * its page (TwoStepSettings) and by the step shown before the admin pages when the API asks for a code
 * (TwoStepGate).
 */

const failureOf = (error: unknown): TwoStepFailure => (error instanceof TwoStepError ? error.kind : "failed");

/** The submit button at the admin console's size (adminButtonClass): 48px, 16px in, Label/Button. */
const SUBMIT_CLASS = "min-h-12 px-4 py-0 font-medium leading-[1.3] tracking-[-0.0075em] whitespace-nowrap";

/** A two-step card: the page colour, a 1px edge, radius 16, 24px in (16 on a phone), its parts 24px apart. */
export function TwoStepCard({ children, labelledBy }: { children: ReactNode; labelledBy?: string }) {
  return (
    <section aria-labelledby={labelledBy} className={`${adminCardClass} flex max-w-xl flex-col gap-6 p-4 sm:p-6`}>
      {children}
    </section>
  );
}

/** A problem that isn't about what was typed (no connection, too many tries): said at once. */
function FormAlert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className={`${T.bodyS} text-danger error-icon`}>
      {children}
    </p>
  );
}

/**
 * The six-digit code and its button. A code that's missing, short or refused is said under the field,
 * and focus goes back to the field (which reads the error out). Any other failure is an alert under the
 * button, and whatever was typed stays. The button stays focusable while it works.
 */
function CodeForm({
  label,
  hint,
  submit,
  busyLabel,
  danger = false,
  autoFocus = false,
  onCode,
  onFailure,
  onCancel,
  wrongCode = "That code isn’t right. Check your app and try again.",
}: {
  label: string;
  hint?: string;
  submit: string;
  busyLabel: string;
  /** The button turns something off (Remove). */
  danger?: boolean;
  autoFocus?: boolean;
  /** Resolves once the code was accepted; rejects with a TwoStepError. */
  onCode: (code: string) => Promise<void>;
  /** A failure the form doesn't explain itself (`expired`, `signed-out`): the host takes over. Return true if it did. */
  onFailure?: (kind: TwoStepFailure) => boolean;
  onCancel?: () => void;
  wrongCode?: string;
}) {
  const id = useId();
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const focusAfterRender = useFocusAfterRender();

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    if (code.length !== TWO_STEP_CODE_LENGTH) {
      setFieldError(`Enter the ${TWO_STEP_CODE_LENGTH}-digit code`);
      focusAfterRender(inputRef.current);
      return;
    }
    setFieldError(null);
    setBusy(true);
    try {
      await onCode(code);
    } catch (error) {
      const kind = failureOf(error);
      if (kind === "wrong-code") {
        setCode("");
        setFieldError(wrongCode);
        focusAfterRender(inputRef.current);
      } else if (!onFailure?.(kind)) {
        setFormError(twoStepMessage(kind));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
      <AuthField
        ref={inputRef}
        id={`${id}-code`}
        name="code"
        label={label}
        hint={hint}
        error={fieldError ?? undefined}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={code}
        onChange={(event) => setCode(twoStepCodeDigits(event.target.value).slice(0, TWO_STEP_CODE_LENGTH))}
        className="w-full max-w-48 font-mono text-lg tracking-[0.2em] tabular-nums"
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" busy={busy} variant={danger ? "danger" : "signal"} className={SUBMIT_CLASS}>
          {busy ? busyLabel : submit}
        </Button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={adminTextButtonClass}>
            Cancel
          </button>
        )}
      </div>
      {formError && <FormAlert>{formError}</FormAlert>}
    </form>
  );
}

/** The key in fours, as authenticator apps show it, so it's easier to type. A line only ever breaks between fours. */
function keyGroups(secret: string): string[] {
  return secret.match(/.{1,4}/g) ?? [];
}

/** Copies the set-up key, and says so. Where the browser can't copy, the key is still on screen to select. */
function CopyKey({ secret }: { secret: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <span className="flex items-center gap-3">
      <button type="button" onClick={copy} className={adminTextButtonClass}>
        Copy key
      </button>
      <span role="status" className={`${T.bodyS} text-muted`}>
        {copied ? "Copied" : ""}
      </span>
    </span>
  );
}

type SetupState = { step: "starting" } | { step: "ready"; details: SetupDetails } | { step: "failed"; kind: TwoStepFailure };

/**
 * Setting up an authenticator app: a QR code to scan (drawn here from the otpauth address Supabase Auth
 * returns) with the same key to type by hand, then a code from the app to finish. The key is made when this
 * mounts, and isn't in use until a code is accepted. Focus starts on the heading; `onDone` once it's on.
 */
export function TwoStepSetup({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
  const headingId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<SetupState>({ step: "starting" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    startTwoStepSetup().then(
      (details) => current && setState({ step: "ready", details }),
      (error: unknown) => current && setState({ step: "failed", kind: failureOf(error) }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  function startAgain() {
    setState({ step: "starting" });
    setAttempt((n) => n + 1);
  }

  function cancel() {
    // The unfinished key is dropped; if that fails, the next set-up removes it (startTwoStepSetup).
    if (state.step === "ready") void removeTwoStep(state.details.factorId).catch(() => {});
    onCancel?.();
  }

  return (
    <TwoStepCard labelledBy={headingId}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className={`${T.h4} outline-offset-4`}>
        Set up two-step sign-in
      </h2>

      {state.step === "starting" && <LoadingState text="Getting your code…" announce />}

      {state.step === "failed" && (
        <div className="flex flex-col items-start gap-4">
          <FormAlert>
            {state.kind === "expired" ? "Couldn’t start the set-up. Try again." : twoStepMessage(state.kind)}
          </FormAlert>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {state.kind !== "not-enabled" && state.kind !== "signed-out" && (
              <button type="button" onClick={startAgain} className={adminButtonClass("outline")}>
                Try again
              </button>
            )}
            {onCancel && (
              <button type="button" onClick={onCancel} className={adminTextButtonClass}>
                Cancel
              </button>
            )}
          </div>
        </div>
      )}

      {state.step === "ready" && (
        <ol className="flex flex-col gap-6">
          <li className="flex flex-col gap-4">
            <p className={T.bodyM}>
              <span className="font-medium">1. Scan this with an authenticator app.</span>{" "}
              <span className="text-muted">Google Authenticator, 1Password and Authy all work.</span>
            </p>
            <CampaignQr text={state.details.uri} label="QR code to set up your authenticator app" />
            <div className="flex flex-col gap-2">
              <p className={`${T.bodyS} text-muted`}>Can’t scan it? Type this key into the app instead.</p>
              <p data-two-step-key="" className={`${T.monoM} rounded-control bg-surface p-3 text-foreground select-all`}>
                {keyGroups(state.details.secret).map((group, index) => (
                  <span key={index} className="inline-block whitespace-pre">
                    {index > 0 ? ` ${group}` : group}
                  </span>
                ))}
              </p>
              <CopyKey secret={state.details.secret} />
            </div>
          </li>
          <li className="flex flex-col gap-4">
            <p className={`${T.bodyM} font-medium`}>2. Enter the code the app shows.</p>
            <CodeForm
              label="6-digit code"
              submit="Turn on"
              busyLabel="Checking…"
              onCode={async (code) => {
                await verifyTwoStepCode(state.details.factorId, code);
                onDone();
              }}
              onFailure={(kind) => {
                if (kind !== "expired") return false;
                setState({ step: "failed", kind: "expired" });
                return true;
              }}
              onCancel={onCancel ? cancel : undefined}
            />
          </li>
        </ol>
      )}
    </TwoStepCard>
  );
}

/**
 * Asking for a code from the app that's already set up, to carry on as an admin on this device. The field
 * takes focus. `onVerified` once the code is accepted; `onGone` if the app set up is no longer there.
 */
export function TwoStepPrompt({ factorId, onVerified, onGone }: { factorId: string; onVerified: () => void; onGone: () => void }) {
  const headingId = useId();
  return (
    <TwoStepCard labelledBy={headingId}>
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className={T.h4}>
          Enter your code
        </h2>
        <p className={`${T.bodyM} text-muted`}>Open your authenticator app and enter the code for Sheltüh.</p>
      </div>
      <CodeForm
        label="6-digit code"
        submit="Continue"
        busyLabel="Checking…"
        autoFocus
        onCode={async (code) => {
          await verifyTwoStepCode(factorId, code);
          onVerified();
        }}
        onFailure={(kind) => {
          if (kind !== "expired") return false;
          onGone();
          return true;
        }}
      />
      <p className={`${T.bodyS} text-muted`}>Can’t get a code? Ask the Sheltüh team to reset two-step sign-in for you.</p>
    </TwoStepCard>
  );
}

/** Turning two-step sign-in off: a current code first (which Supabase Auth needs before it removes the app), then it's removed. */
export function TwoStepRemove({ factorId, onRemoved, onCancel }: { factorId: string; onRemoved: () => void; onCancel: () => void }) {
  const headingId = useId();
  return (
    <TwoStepCard labelledBy={headingId}>
      <div className="flex flex-col gap-2">
        <h2 id={headingId} className={T.h4}>
          Remove two-step sign-in
        </h2>
        <p className={`${T.bodyM} text-muted`}>Enter a code from your authenticator app to confirm.</p>
      </div>
      <CodeForm
        label="6-digit code"
        submit="Remove"
        busyLabel="Removing…"
        danger
        autoFocus
        onCode={async (code) => {
          await verifyTwoStepCode(factorId, code);
          await removeTwoStep(factorId);
          onRemoved();
        }}
        onFailure={(kind) => {
          // Already gone (removed in another tab): that's what was asked for.
          if (kind !== "expired") return false;
          onRemoved();
          return true;
        }}
        onCancel={onCancel}
      />
    </TwoStepCard>
  );
}
