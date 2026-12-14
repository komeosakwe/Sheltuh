"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import AuthField, { fieldsForAuthError, useFocusAfterRender, type AuthErrorField } from "@/components/auth/AuthField";
import HumanCheckField from "@/components/auth/HumanCheckField";
import { Button } from "@/components/ui/Button";
import { track } from "@/lib/analytics";
import { LinkTryAgainError, useAuth } from "@/lib/auth/AuthContext";
import { EMAIL_CODE_LIFETIME } from "@/lib/auth/code-expiry";
import { clearPendingSignup, hasFreshPendingSignup, isPendingSignupFor } from "@/lib/auth/pending-signup";
import { HUMAN_CHECK_CANCELLED, useHumanCheck } from "@/lib/auth/useHumanCheck";
import { DEFAULT_AFTER_SIGN_IN, safeNextPath, withNext } from "@/lib/safe-next-path";

const FORM_ERROR_ID = "verify-error";

/** Supabase's token hash (hex today): anything else in the fragment is ignored. */
const TOKEN_HASH_PATTERN = /^[A-Za-z0-9_-]{20,128}$/;

/** The link's state: still reading the fragment, none, or a hash, and whether this browser did the sign-up. */
type LinkState = { status: "reading" } | { status: "none" } | { status: "ready"; hash: string; sameBrowser: boolean };

const noSubscribe = () => () => {};

/**
 * Fields are checked here before Supabase is called; on any error, focus goes
 * to the first invalid field, which is marked and described by its error.
 * "Resend code" stays focusable while it sends (busy, not disabled), and asks
 * for the email if it's empty rather than being disabled without saying why.
 *
 * The `?email=` sign-up and sign-in send here with is read once, into the
 * field, and taken out of the address bar (history.replaceState, which Next
 * syncs with useSearchParams), so the address isn't left in the URL, history
 * or a copied link. `next` stays.
 *
 * The sign-up email's Verify email button lands here with `#token_hash=`
 * (lib/server/auth-email-templates.ts; a fragment, so it never reaches a
 * server or a log): read once and taken out of the address bar. In the
 * browser that signed up (lib/auth/pending-signup.ts) it shows one Verify
 * email button (a tap, not on load, so a mail scanner opening the link can't
 * use it up), and after confirming checks the address is the one signed up
 * here, else signs this browser out again. Anywhere else, and if the link is
 * used or expired, it's the code form, saying why.
 *
 * Cloudflare Turnstile (lib/auth/useHumanCheck.ts) guards only "Resend code",
 * so its widget (and Cloudflare's script) is added only once that's pressed.
 */
export default function VerifyForm() {
  const auth = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  // Where to go once verified (and signed in): a safe ?next= path, or the dashboard.
  const next = searchParams.get("next") ?? undefined;
  const [code, setCode] = useState("");
  // The email's one-tap link, until it's used or fails.
  const [link, setLink] = useState<LinkState>({ status: "reading" });
  const capturedLink = useRef<LinkState | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; code?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [errorFields, setErrorFields] = useState<AuthErrorField[]>([]);
  const [resendMessage, setResendMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const focusAfterRender = useFocusAfterRender();
  // For "Resend code" only: confirming the code (verifyOtp) isn't guarded.
  const humanCheck = useHumanCheck("resend-code");
  // "Paste code", where the browser lets a page read the clipboard (false on the server, which can't know).
  const canPaste = useSyncExternalStore(
    noSubscribe,
    () => typeof navigator.clipboard?.readText === "function",
    () => false,
  );
  // The widget is rendered (and Cloudflare's script loaded) from the first "Resend code" on.
  const [checkShown, setCheckShown] = useState(false);

  // Once read into the field, the email leaves the address bar.
  const emailInUrl = searchParams.has("email");
  useEffect(() => {
    if (!emailInUrl) return;
    const url = new URL(window.location.href);
    url.searchParams.delete("email");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [emailInUrl]);

  // The link's #token_hash, read once (kept in a ref for StrictMode's second run) and taken off the address bar.
  useEffect(() => {
    if (!capturedLink.current) {
      const hash = new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token_hash");
      capturedLink.current =
        hash && TOKEN_HASH_PATTERN.test(hash) ? { status: "ready", hash, sameBrowser: hasFreshPendingSignup() } : { status: "none" };
      // Only a link's fragment goes; any other one stays.
      if (hash) window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
    const state = capturedLink.current;
    // Deferred so the effect body itself never calls setState.
    queueMicrotask(() => setLink(state));
  }, []);

  if (!auth.configured) {
    return (
      <p role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
        Accounts aren&rsquo;t configured in this environment yet.
      </p>
    );
  }

  function showServerError(message: string, fallback: AuthErrorField[]) {
    const fields = fieldsForAuthError(message, fallback);
    setError(message);
    setErrorFields(fields);
    if (fields.includes("email")) focusAfterRender(emailRef.current);
    else if (fields.includes("code")) focusAfterRender(codeRef.current);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    setError(null);
    setErrorFields([]);
    setResendMessage(null);
    const missing = {
      email: email.trim() ? undefined : "Enter your email",
      code: code.trim() ? undefined : "Enter the verification code",
    };
    setFieldErrors(missing);
    if (missing.email || missing.code) {
      focusAfterRender(missing.email ? emailRef.current : codeRef.current);
      return;
    }
    setLoading(true);
    try {
      // Confirming also signs the new account in.
      await auth.confirmSignUp(email.trim(), code.trim());
      track("sign_up_completed", { signup_method: "email" });
      router.push(safeNextPath(next) ?? DEFAULT_AFTER_SIGN_IN);
    } catch (err) {
      showServerError(err instanceof Error ? err.message : "Couldn't verify that code.", ["code"]);
    } finally {
      setLoading(false);
    }
  }

  /** "Paste code": the clipboard's digits into the field (copied from the email). Nothing usable: says so. */
  async function handlePaste() {
    setFieldErrors((errors) => ({ ...errors, code: undefined }));
    try {
      const digits = (await navigator.clipboard.readText()).replace(/\D/g, "");
      if (digits.length < 6 || digits.length > 10) {
        setFieldErrors((errors) => ({ ...errors, code: "No code to paste. Copy the code from the email first." }));
        focusAfterRender(codeRef.current);
        return;
      }
      setCode(digits);
      focusAfterRender(codeRef.current);
    } catch {
      // Refused (or dismissed): they can still type or long-press paste.
      focusAfterRender(codeRef.current);
    }
  }

  async function handleLink(hash: string) {
    if (loading) return;
    setError(null);
    setErrorFields([]);
    setLoading(true);
    try {
      const confirmed = await auth.confirmSignUpLink(hash);
      if (!(await isPendingSignupFor(confirmed))) {
        // Not the address signed up here: don't stay signed in to it.
        await auth.signOut("local").catch(() => {});
        setLink({ status: "none" });
        setError("That link is for a different sign-up. Enter the code from the email instead.");
        focusAfterRender(emailRef.current);
        return;
      }
      clearPendingSignup();
      track("sign_up_completed", { signup_method: "email" });
      router.push(safeNextPath(next) ?? DEFAULT_AFTER_SIGN_IN);
    } catch (err) {
      if (err instanceof LinkTryAgainError) {
        // The link may still work: keep the button.
        setError(err.message);
        return;
      }
      // Used, expired or not a link we sent: back to the code form, saying so.
      setLink({ status: "none" });
      setError("That link has expired or was already used. Enter the code from the email, or resend it.");
      focusAfterRender(emailRef.current);
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    if (resending) return;
    setError(null);
    setErrorFields([]);
    setResendMessage(null);
    if (!email.trim()) {
      setFieldErrors({ email: "Enter your email" });
      focusAfterRender(emailRef.current);
      return;
    }
    setFieldErrors({});
    setResending(true);
    setCheckShown(true);
    // The address the code goes to: an edit made while the check runs mustn't change it.
    const address = email.trim();
    try {
      const token = await humanCheck.getToken();
      // The form went while it waited: send nothing.
      if (token === HUMAN_CHECK_CANCELLED) return;
      await auth.resendConfirmationCode(address, token);
      // Verify email then confirms with the address the new code went to.
      setEmail(address);
      // Supabase answers the same whether or not it sent one (none for an address that's already verified).
      setResendMessage("If this email still needs verifying, a new code is on its way.");
    } catch (err) {
      showServerError(err instanceof Error ? err.message : "Couldn't resend the code.", ["email"]);
    } finally {
      // The token is used up either way.
      humanCheck.reset();
      setResending(false);
    }
  }

  const invalidBy = (field: AuthErrorField) => (errorFields.includes(field) ? FORM_ERROR_ID : undefined);

  if (link.status === "ready" && link.sameBrowser) {
    const hash = link.hash;
    return (
      <div className="flex flex-col gap-4">
        <p className="text-base text-foreground">Tap below to finish creating your account.</p>
        {error && (
          <p id={FORM_ERROR_ID} role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="button" busy={loading} className="w-full" onClick={() => void handleLink(hash)}>
          {loading ? "Verifying…" : "Verify email"}
        </Button>
      </div>
    );
  }
  // From the email, but not in the browser that signed up: the code, with why.
  const otherBrowser = link.status === "ready";

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      {otherBrowser && (
        <p className="text-sm text-foreground">
          The Verify email button only works in the browser you signed up in. Here, enter your email and the code from
          the email.
        </p>
      )}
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
      <AuthField
        ref={codeRef}
        id="code"
        label="Verification code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        name="code"
        required
        value={code}
        onChange={(e) => setCode(e.target.value)}
        hint={`Codes last ${EMAIL_CODE_LIFETIME}.`}
        labelAside={
          canPaste ? (
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="inline-flex min-h-11 items-center text-sm text-accent underline underline-offset-2"
            >
              Paste code
            </button>
          ) : undefined
        }
        error={fieldErrors.code}
        invalidBy={invalidBy("code")}
      />

      {error && (
        <p id={FORM_ERROR_ID} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {/* Always mounted, so the message is announced when it arrives. */}
      <p role="status" className="text-sm text-accent empty:hidden">
        {resendMessage}
      </p>

      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" busy={loading} className="w-full">
          {loading ? "Verifying…" : "Verify email"}
        </Button>
        <button
          type="button"
          onClick={handleResend}
          aria-disabled={resending ? true : undefined}
          className="inline-flex min-h-11 items-center text-sm text-accent underline underline-offset-2 aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
        >
          {resending ? "Sending…" : "Resend code"}
        </button>
      </div>
      {checkShown && <HumanCheckField check={humanCheck} />}

      <p className="text-sm text-muted">
        <Link href={withNext("/login", next)} className="text-accent underline underline-offset-2">
          Back to sign in
        </Link>
      </p>
    </form>
  );
}
