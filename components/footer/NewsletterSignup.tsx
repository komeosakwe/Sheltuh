"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import DotsMark from "@/components/brand/DotsMark";
import DemoNotice from "@/components/DemoNotice";
import { FOOTER_LABEL_CLASS } from "@/components/footer/footer-styles";
import { Button } from "@/components/ui/Button";
import { ApiError, isApiConfigured } from "@/lib/api/client";
import { subscribeToNewsletter } from "@/lib/api/newsletter";
import type { NewsletterErrorCode } from "@/lib/api/types";
import { emailError } from "@/lib/auth/password-rules";
import { emailSuggestionOf } from "@/lib/buyer-email";
import { firstFieldError } from "@/lib/newsletter-errors";
import { currentNewsletterConsent } from "@/lib/newsletter";

/** The footer's wording, from the consent registry (heading, small print and button): what's shown is what's recorded with the sign-up. */
const CONSENT = currentNewsletterConsent("footer");

/** Pages whose own form has an Email field and a Sign up (or is about the account's email): no second one in the footer. */
const HIDDEN_ON = ["/signup", "/login", "/verify", "/newsletter"];

export const NEWSLETTER_SENT = "Check your inbox to confirm.";

/** The short line for each refusal the subscribe route sends (lib/api/newsletter.ts). */
const MESSAGES: Partial<Record<NewsletterErrorCode, string>> = {
  rate_limited: "Too many tries. Try again later.",
  newsletter_busy: "Sign-ups are busy right now. Try again later.",
  newsletter_unavailable: "Email sign-up isn't available right now. Try again later.",
  email_typo: "That email looks mistyped.",
  email_no_mail: "That email address can't receive email.",
};
const INVALID_EMAIL = "Enter a valid email address.";

/** What went wrong, in words, and whether it's about the address (so the field is marked and focused). */
interface Problem {
  message: string;
  field: boolean;
  /** The server's corrected address, for "Did you mean …?". */
  suggestion: string | null;
}

function problemFor(err: unknown): Problem {
  if (err instanceof ApiError) {
    const code = typeof err.body?.code === "string" ? (err.body.code as NewsletterErrorCode) : undefined;
    const known = code ? MESSAGES[code] : undefined;
    if (code === "email_typo" || code === "email_no_mail") {
      return { message: known ?? INVALID_EMAIL, field: true, suggestion: emailSuggestionOf(err) };
    }
    if (known) return { message: known, field: false, suggestion: null };
    if (err.status === 400 && err.fieldErrors?.email) return { message: INVALID_EMAIL, field: true, suggestion: null };
    // An out-of-date page (its consent version refused): the field error's own words say what to do. No connection:
    // the client's message does.
    if (err.status === 400) return { message: firstFieldError(err) ?? err.message, field: false, suggestion: null };
    if (err.status === 0) return { message: err.message, field: false, suggestion: null };
  }
  return { message: "Couldn't sign you up just now. Try again in a moment.", field: false, suggestion: null };
}

/**
 * The weekly "what's on" email's sign-up, in the site footer (an ink section in both themes): "What's on each week",
 * an Email field and Sign up, then the registry's small print in Plex Mono with the Privacy Policy right under it.
 * Double opt-in: Sign up emails a link (POST /api/newsletter/subscribe), and "Check your inbox to confirm." is
 * announced in a status region whatever the address's history. Nothing is fetched until Sign up is pressed.
 *
 * The field is checked before anything is sent, and the API's refusals are short lines (an alert that describes the
 * field when it's about the address, which then takes focus); a mistyped domain offers the server's "Did you mean …?"
 * with Use this. Sign up stays focusable while it works (busy, not disabled).
 *
 * `nl_hp` is a honeypot: an off-screen field in an aria-hidden wrapper, out of the tab order and autofill, sent as
 * the browser left it (a person leaves it empty; a bot that fills it gets the same answer and nothing is stored).
 *
 * "What's on each week" names the section (a region landmark) but isn't a heading, as the footer's other labels
 * aren't: the footer is on every page, and stays out of each page's own heading outline.
 *
 * In the demo (no live API) the field and button are disabled and say so: nothing is ever sent.
 *
 * Not shown on /signup, /login and /verify, whose own forms have an Email field and a Sign up, or on /newsletter/*
 * (the confirm page is about this very sign-up). A new page starts a fresh form (keyed on the path): an earlier
 * page's "Check your inbox", error or half-typed address doesn't follow the person around the site.
 *
 * Rendered only while the weekly email is switched on (lib/newsletter-flag.ts, components/Footer.tsx).
 */
export default function NewsletterSignup() {
  const pathname = usePathname();
  if (pathname && HIDDEN_ON.some((path) => pathname === path || pathname.startsWith(`${path}/`))) return null;
  return <NewsletterSignupForm key={pathname ?? ""} />;
}

function NewsletterSignupForm() {
  const id = useId();
  const headingId = `${id}-heading`;
  const inputId = `${id}-email`;
  const errorId = `${id}-error`;
  const hintId = `${id}-hint`;
  const demoId = `${id}-demo`;
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const honeypotRef = useRef<HTMLInputElement>(null);
  const demo = !isApiConfigured;

  const fieldInvalid = problem?.field === true;
  const describedBy = [problem ? errorId : null, hintId, demo ? demoId : null].filter(Boolean).join(" ");

  function takeSuggestion(suggestion: string) {
    setEmail(suggestion);
    setProblem(null);
    inputRef.current?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (demo || busy) return;
    setSent(false);
    const address = email.trim();
    const invalid = emailError(address);
    if (invalid) {
      setProblem({ message: address ? INVALID_EMAIL : "Enter your email address.", field: true, suggestion: null });
      inputRef.current?.focus();
      return;
    }
    setProblem(null);
    setBusy(true);
    try {
      await subscribeToNewsletter({
        email: address,
        consentVersion: CONSENT.version,
        nl_hp: honeypotRef.current?.value ?? "",
      });
      setEmail("");
      setSent(true);
    } catch (err) {
      const next = problemFor(err);
      setProblem(next);
      if (next.field) inputRef.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      data-newsletter-signup=""
      className="mt-12 grid gap-6 border-t border-footer-line pt-8 lg:grid-cols-2 lg:items-start lg:gap-16 lg:pt-12"
    >
      <div className="flex flex-col items-start gap-3">
        <DotsMark size="sm" className="text-signal" />
        <p id={headingId} className="font-heading text-3xl leading-9 text-balance lg:text-4xl lg:leading-10">
          {CONSENT.label}
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate aria-labelledby={headingId} className="relative flex w-full flex-col gap-2 lg:max-w-lg lg:justify-self-end">
        <label htmlFor={inputId} className={FOOTER_LABEL_CLASS}>
          Email
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            ref={inputRef}
            id={inputId}
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            spellCheck={false}
            autoCapitalize="none"
            enterKeyHint="send"
            required
            disabled={demo}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              if (problem) setProblem(null);
              if (sent) setSent(false);
            }}
            aria-invalid={fieldInvalid ? true : undefined}
            aria-describedby={describedBy}
            // 16px text, so iOS doesn't zoom in on focus; 48px tall, as Sign up.
            className="min-h-12 w-full min-w-0 px-4 py-2 text-base sm:flex-1"
          />
          <Button
            type="submit"
            variant="solid"
            busy={busy}
            aria-disabled={demo ? true : undefined}
            aria-describedby={demo ? demoId : undefined}
            className="w-full shrink-0 sm:w-auto"
          >
            {busy ? "Signing up…" : CONSENT.action}
          </Button>
        </div>

        {/* Bots fill every field; people never see or reach this one. */}
        <div aria-hidden="true" className="sr-only">
          <label htmlFor={`${id}-hp`}>Leave this empty</label>
          <input ref={honeypotRef} id={`${id}-hp`} type="text" name="nl_hp" tabIndex={-1} autoComplete="off" defaultValue="" />
        </div>

        {problem && (
          <div className="flex flex-col items-start">
            <p id={errorId} role="alert" className="text-sm text-danger">
              {problem.message}
              {problem.suggestion && (
                <>
                  {" "}
                  Did you mean <span className="font-semibold wrap-anywhere text-foreground">{problem.suggestion}</span>?
                </>
              )}
            </p>
            {problem.suggestion && (
              <button
                type="button"
                onClick={() => problem.suggestion && takeSuggestion(problem.suggestion)}
                aria-describedby={errorId}
                className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4"
              >
                Use this
              </button>
            )}
          </div>
        )}
        {/* Always mounted, so the result is read out when it arrives. */}
        <p role="status" className="text-sm font-semibold text-foreground empty:hidden">
          {sent ? NEWSLETTER_SENT : ""}
        </p>

        <p id={hintId} className={`mt-1 ${FOOTER_LABEL_CLASS}`}>
          {CONSENT.hint}
        </p>
        <Link
          href="/privacy"
          className="inline-flex min-h-6 items-center self-start font-mono text-xs leading-4 text-foreground underline underline-offset-4"
        >
          Privacy Policy
        </Link>
        {demo && (
          <div id={demoId} className="mt-2">
            <DemoNotice>Not available in this demo.</DemoNotice>
          </div>
        )}
      </form>
    </section>
  );
}
