"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import AuthField, { fieldsForAuthError, useFocusAfterRender, type AuthErrorField } from "@/components/auth/AuthField";
import HumanCheckField from "@/components/auth/HumanCheckField";
import { AgreeNote } from "@/components/auth/LegalNote";
import PasswordField from "@/components/auth/PasswordField";
import { Button } from "@/components/ui/Button";
import { useAuth } from "@/lib/auth/AuthContext";
import { rememberPendingSignup } from "@/lib/auth/pending-signup";
import { emailError, passwordError } from "@/lib/auth/password-rules";
import { HUMAN_CHECK_CANCELLED, useHumanCheck } from "@/lib/auth/useHumanCheck";
import { withNext } from "@/lib/safe-next-path";

const FORM_ERROR_ID = "signup-error";

type Field = "email" | "password";

/**
 * `next` is the raw `?next=` return path, carried on to /verify (and back to sign in).
 * Fields are checked here before Supabase is called: a filled field on blur,
 * all of them on submit, where focus goes to the first invalid field, which is
 * marked and described by its error. The password rules tick live (PasswordField),
 * shown once the password is focused or filled. The page's one privacy line
 * (AgreeNote, for Apple and Google above too) sits right under Sign up.
 */
export default function SignupForm({ next }: { next?: string } = {}) {
  const auth = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<AuthErrorField[]>([]);
  const [loading, setLoading] = useState(false);
  /** The address already has an account (Supabase sent no code): say so, with the ways in, instead of /verify. */
  const [existing, setExisting] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const focusAfterRender = useFocusAfterRender();
  const humanCheck = useHumanCheck("sign-up");

  if (!auth.configured) {
    return (
      <p role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
        Accounts aren&rsquo;t configured in this environment yet.
      </p>
    );
  }

  /** The field's input, for moving focus to it (handlers only). */
  function inputFor(field: Field): HTMLInputElement | null {
    return { email: emailRef, password: passwordRef }[field].current;
  }

  function check(field: Field, value: string): string | undefined {
    return field === "email" ? emailError(value) : passwordError(value, "Enter your password");
  }

  /** Blur: a filled field's problem, shown now. Change: clears (or updates) an error already shown. */
  function checkField(field: Field, value: string, when: "blur" | "change") {
    if (when === "blur" ? !value : !fieldErrors[field]) return;
    setFieldErrors((errors) => ({ ...errors, [field]: check(field, value) }));
  }

  function validate(): Partial<Record<Field, string>> {
    return { email: check("email", email), password: check("password", password) };
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setError(null);
    setErrorFields([]);
    setExisting(false);
    const errors = validate();
    setFieldErrors(errors);
    const firstInvalid = (["email", "password"] as const).find((field) => errors[field]);
    if (firstInvalid) {
      focusAfterRender(inputFor(firstInvalid));
      return;
    }

    setLoading(true);
    try {
      const token = await humanCheck.getToken();
      // The form went while it waited: send nothing.
      if (token === HUMAN_CHECK_CANCELLED) return;
      const result = await auth.signUp(email.trim(), password, token);
      if (result.existing) {
        setExisting(true);
        setErrorFields(["email"]);
        focusAfterRender(emailRef.current);
        return;
      }
      // So the email's Verify email button works in this browser (and only here: lib/auth/pending-signup.ts).
      await rememberPendingSignup(email.trim());
      router.push(withNext("/verify", next, { email: email.trim() }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn't sign up.";
      const fields = fieldsForAuthError(message, ["email"]);
      setError(message);
      setErrorFields(fields);
      if (fields.includes("email")) focusAfterRender(emailRef.current);
      else if (fields.includes("password")) focusAfterRender(passwordRef.current);
    } finally {
      // The token is used up either way.
      humanCheck.reset();
      setLoading(false);
    }
  }

  const invalidBy = (field: AuthErrorField) => (errorFields.includes(field) ? FORM_ERROR_ID : undefined);

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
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
        onChange={(e) => {
          setEmail(e.target.value);
          if (existing) {
            setExisting(false);
            setErrorFields([]);
          }
          checkField("email", e.target.value, "change");
        }}
        onBlur={() => checkField("email", email, "blur")}
        error={fieldErrors.email}
        invalidBy={invalidBy("email")}
      />
      <PasswordField
        ref={passwordRef}
        id="password"
        label="Password"
        autoComplete="new-password"
        name="password"
        required
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
          checkField("password", e.target.value, "change");
        }}
        onBlur={() => checkField("password", password, "blur")}
        error={fieldErrors.password}
        invalidBy={invalidBy("password")}
        rules
      />

      {error && (
        <p id={FORM_ERROR_ID} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {existing && (
        <p id={FORM_ERROR_ID} role="alert" className="text-sm text-foreground">
          You already have an account with this email.{" "}
          <Link href={withNext("/login", next)} className="text-accent underline underline-offset-2">
            Sign in
          </Link>{" "}
          or{" "}
          <Link href={withNext("/forgot-password", next)} className="text-accent underline underline-offset-2">
            reset your password
          </Link>
          .
        </p>
      )}

      <Button type="submit" variant="signal" busy={loading} className="w-full">
        {loading ? "Creating account…" : "Sign up"}
      </Button>
      <HumanCheckField check={humanCheck} />
      <AgreeNote />

      <p className="text-sm text-muted">
        Already have an account?{" "}
        <Link href={withNext("/login", next)} className="text-accent underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </form>
  );
}
