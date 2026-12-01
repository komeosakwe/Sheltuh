"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import AuthField, { fieldsForAuthError, useFocusAfterRender, type AuthErrorField } from "@/components/auth/AuthField";
import HumanCheckField from "@/components/auth/HumanCheckField";
import PasswordField from "@/components/auth/PasswordField";
import { Button, ButtonLink } from "@/components/ui/Button";
import { SessionAlreadyEndedError, SignOutEverywhereError, useAuth } from "@/lib/auth/AuthContext";
import { emailError, passwordError } from "@/lib/auth/password-rules";
import { HUMAN_CHECK_CANCELLED, useHumanCheck } from "@/lib/auth/useHumanCheck";
import { withNext } from "@/lib/safe-next-path";

const FORM_ERROR_ID = "reset-error";

/** The password is the new one, but the account's other sessions may still be signed in, and this one is. */
const STILL_SIGNED_IN = "Your password was changed, but we couldn’t sign you out everywhere. You’re still signed in on this device.";
/** The password is the new one, but the reset code's session had already ended, so nothing else was signed out. */
const ALREADY_ENDED =
  "Your password was changed, but this browser was already signed out, so other devices weren’t. Sign in with your new password, then sign out.";

/**
 * After the password changed but signing out everywhere didn't (lib/auth/AuthContext.tsx): still signed in
 * here (Try again; `tries` re-announces the words each time it fails), or signed out here already.
 */
type AfterReset = { kind: "still-signed-in"; tries: number } | { kind: "already-ended" };

type Field = "email" | "code" | "newPassword";

/**
 * `next` is the raw `?next=` return path, carried back to sign in.
 * Fields are checked here before Supabase is called; on any error, focus goes
 * to the first invalid field, which is marked and described by its error.
 */
export default function ForgotPasswordForm({ next }: { next?: string } = {}) {
  const auth = useAuth();
  const router = useRouter();
  const [step, setStep] = useState<"request" | "confirm">("request");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<Field[]>([]);
  const [loading, setLoading] = useState(false);
  // The reset went through but signing out everywhere didn't: the form gives way to what's left to do.
  const [afterReset, setAfterReset] = useState<AfterReset | null>(null);
  const [finishing, setFinishing] = useState<"everywhere" | "here" | null>(null);
  const tryAgainRef = useRef<HTMLButtonElement>(null);
  const signInRef = useRef<HTMLAnchorElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const newPasswordRef = useRef<HTMLInputElement>(null);
  const focusAfterRender = useFocusAfterRender();
  // Only the request is guarded: confirming the code (verifyOtp) isn't.
  const humanCheck = useHumanCheck("reset-password");

  // The form's button went with the form: focus goes to what's left to do (Try again, or Sign in).
  const afterResetKind = afterReset?.kind;
  useEffect(() => {
    if (afterResetKind === "still-signed-in") tryAgainRef.current?.focus();
    if (afterResetKind === "already-ended") signInRef.current?.focus();
  }, [afterResetKind]);

  if (!auth.configured) {
    return (
      <p role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
        Accounts aren&rsquo;t configured in this environment yet.
      </p>
    );
  }

  /** The field's input, for moving focus to it (handlers only). */
  function inputFor(field: Field): HTMLInputElement | null {
    return { email: emailRef, code: codeRef, newPassword: newPasswordRef }[field].current;
  }

  function reset() {
    setError(null);
    setErrorFields([]);
  }

  /** Shows field errors; true (and focus on the first) if there are any. */
  function invalid(errors: Partial<Record<Field, string>>, order: Field[]): boolean {
    setFieldErrors(errors);
    const first = order.find((field) => errors[field]);
    if (first) focusAfterRender(inputFor(first));
    return Boolean(first);
  }

  function showServerError(message: string, fallback: AuthErrorField[]) {
    // The service's "password" means the new one here.
    const fields = fieldsForAuthError(message, fallback).map((field): Field => (field === "password" ? "newPassword" : field));
    setError(message);
    setErrorFields(fields);
    const first = (["email", "code", "newPassword"] as const).find((field) => fields.includes(field));
    if (first) focusAfterRender(inputFor(first));
  }

  async function handleRequestCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    reset();
    if (invalid({ email: emailError(email) }, ["email"])) return;
    // The address as submitted: the field stays editable while the human check runs.
    const address = email.trim();
    setLoading(true);
    try {
      const token = await humanCheck.getToken();
      // The form went while it waited: send nothing.
      if (token === HUMAN_CHECK_CANCELLED) return;
      await auth.forgotPassword(address, token);
      // The confirm step says, and confirms, the address the code went to (not one typed since).
      setEmail(address);
      setFieldErrors({});
      setStep("confirm");
    } catch (err) {
      showServerError(err instanceof Error ? err.message : "Couldn't send a reset code.", ["email"]);
    } finally {
      // The token is used up either way.
      humanCheck.reset();
      setLoading(false);
    }
  }

  async function handleConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    reset();
    const errors: Partial<Record<Field, string>> = {};
    if (!code.trim()) errors.code = "Enter the reset code";
    errors.newPassword = passwordError(newPassword, "Enter your new password");
    if (invalid(errors, ["code", "newPassword"])) return;
    setLoading(true);
    try {
      await auth.confirmForgotPassword(email.trim(), code.trim(), newPassword);
      router.push(withNext("/login", next));
    } catch (err) {
      if (passwordChangedAnyway(err)) return;
      showServerError(err instanceof Error ? err.message : "Couldn't reset your password.", ["code"]);
    } finally {
      setLoading(false);
    }
  }

  /**
   * Whether `err` is the sign-out after a changed password failing (then shown as such): the code is used up and
   * the new password set, so neither stays on screen.
   */
  function passwordChangedAnyway(err: unknown): boolean {
    const kind =
      err instanceof SessionAlreadyEndedError ? "already-ended" : err instanceof SignOutEverywhereError ? "still-signed-in" : null;
    if (!kind) return false;
    setCode("");
    setNewPassword("");
    setAfterReset((prev) => (kind === "already-ended" ? { kind } : { kind, tries: prev?.kind === "still-signed-in" ? prev.tries + 1 : 0 }));
    return true;
  }

  async function finishEverywhere() {
    if (finishing) return;
    setFinishing("everywhere");
    try {
      await auth.finishPasswordReset();
      router.push(withNext("/login", next));
    } catch (err) {
      // Still signed in here: the words again (or signed out here after all).
      if (!passwordChangedAnyway(err)) setAfterReset((prev) => (prev?.kind === "still-signed-in" ? { ...prev, tries: prev.tries + 1 } : prev));
    } finally {
      setFinishing(null);
    }
  }

  async function finishHere() {
    if (finishing) return;
    setFinishing("here");
    // This browser only (never rejects); not the person's own Sign out, so an accept link kept in this tab stays.
    await auth.signOut("local");
    router.push(withNext("/login", next));
  }

  if (afterReset?.kind === "already-ended") {
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-sm text-danger">
          {ALREADY_ENDED}
        </p>
        <ButtonLink ref={signInRef} href={withNext("/login", next)} className="w-full">
          Sign in
        </ButtonLink>
      </div>
    );
  }

  if (afterReset?.kind === "still-signed-in") {
    return (
      <div className="flex flex-col gap-4">
        <p key={afterReset.tries} role="alert" className="text-sm text-danger">
          {STILL_SIGNED_IN}
        </p>
        <Button
          ref={tryAgainRef}
          busy={finishing !== null}
          onClick={finishEverywhere}
          className="w-full"
        >
          {finishing === "everywhere" ? "Signing out…" : "Try again"}
        </Button>
        <Button variant="outline" busy={finishing !== null} onClick={finishHere} className="w-full">
          {finishing === "here" ? "Signing out…" : "Sign out of this device only"}
        </Button>
      </div>
    );
  }

  const invalidBy = (field: Field) => (errorFields.includes(field) ? FORM_ERROR_ID : undefined);
  const formError = error && (
    <p id={FORM_ERROR_ID} role="alert" className="text-sm text-danger">
      {error}
    </p>
  );

  if (step === "request") {
    return (
      <form onSubmit={handleRequestCode} className="flex flex-col gap-4" noValidate>
        <AuthField
          ref={emailRef}
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          name="email"
          inputMode="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={fieldErrors.email}
          invalidBy={invalidBy("email")}
        />
        {formError}
        <Button type="submit" busy={loading} className="w-full">
          {loading ? "Sending…" : "Send reset code"}
        </Button>
        <HumanCheckField check={humanCheck} />
        <p className="text-sm text-muted">
          <Link href={withNext("/login", next)} className="text-accent underline underline-offset-2">
            Back to sign in
          </Link>
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={handleConfirm} className="flex flex-col gap-4" noValidate>
      <p className="text-sm text-muted">Code sent to {email}.</p>
      <AuthField
        ref={codeRef}
        id="code"
        label="Reset code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        name="code"
        required
        value={code}
        onChange={(e) => setCode(e.target.value)}
        error={fieldErrors.code}
        invalidBy={invalidBy("code")}
      />
      <PasswordField
        ref={newPasswordRef}
        id="newPassword"
        label="New password"
        autoComplete="new-password"
        name="newPassword"
        required
        value={newPassword}
        onChange={(e) => {
          setNewPassword(e.target.value);
          if (fieldErrors.newPassword) setFieldErrors((f) => ({ ...f, newPassword: passwordError(e.target.value, "Enter your new password") }));
        }}
        onBlur={() => {
          if (newPassword) setFieldErrors((f) => ({ ...f, newPassword: passwordError(newPassword, "Enter your new password") }));
        }}
        error={fieldErrors.newPassword}
        invalidBy={invalidBy("newPassword")}
        rules
      />
      {formError}
      <Button type="submit" busy={loading} className="w-full">
        {loading ? "Resetting…" : "Reset password"}
      </Button>
    </form>
  );
}
