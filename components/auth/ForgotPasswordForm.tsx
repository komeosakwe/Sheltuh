"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import AuthField, { fieldsForAuthError, useFocusAfterRender, type AuthErrorField } from "@/components/auth/AuthField";
import HumanCheckField from "@/components/auth/HumanCheckField";
import PasswordField from "@/components/auth/PasswordField";
import { Button } from "@/components/ui/Button";
import { SignOutEverywhereError, useAuth } from "@/lib/auth/AuthContext";
import { emailError, passwordError } from "@/lib/auth/password-rules";
import { HUMAN_CHECK_CANCELLED, useHumanCheck } from "@/lib/auth/useHumanCheck";
import { withNext } from "@/lib/safe-next-path";

const FORM_ERROR_ID = "reset-error";

/** The password is the new one, but the other sessions are still signed in: Try again only does the sign-out. */
const SIGN_OUT_FAILED = "Your password was changed, but we couldn’t sign you out everywhere. Check your connection, then press Try again.";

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
  // The reset went through but signing out everywhere didn't (lib/auth/AuthContext.tsx, SignOutEverywhereError).
  const [passwordChanged, setPasswordChanged] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const newPasswordRef = useRef<HTMLInputElement>(null);
  const focusAfterRender = useFocusAfterRender();
  // Only the request is guarded: confirming the code (verifyOtp) isn't.
  const humanCheck = useHumanCheck("reset-password");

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
    if (passwordChanged) return retrySignOut();
    const errors: Partial<Record<Field, string>> = {};
    if (!code.trim()) errors.code = "Enter the reset code";
    errors.newPassword = passwordError(newPassword, "Enter your new password");
    if (invalid(errors, ["code", "newPassword"])) return;
    setLoading(true);
    try {
      await auth.confirmForgotPassword(email.trim(), code.trim(), newPassword);
      router.push(withNext("/login", next));
    } catch (err) {
      if (err instanceof SignOutEverywhereError) {
        // The code is used up: what's left is the sign-out, which Try again does (still signed in, so it can).
        setPasswordChanged(true);
        setError(SIGN_OUT_FAILED);
        return;
      }
      showServerError(err instanceof Error ? err.message : "Couldn't reset your password.", ["code"]);
    } finally {
      setLoading(false);
    }
  }

  async function retrySignOut() {
    setLoading(true);
    try {
      await auth.signOut();
      router.push(withNext("/login", next));
    } catch {
      // Still signed in, everywhere: the same words again (role="alert" says them again).
      setError(SIGN_OUT_FAILED);
    } finally {
      setLoading(false);
    }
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
        readOnly={passwordChanged}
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
        readOnly={passwordChanged}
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
        {passwordChanged ? (loading ? "Signing out…" : "Try again") : loading ? "Resetting…" : "Reset password"}
      </Button>
    </form>
  );
}
