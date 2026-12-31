"use client";

import Link from "next/link";
import { useState } from "react";
import HumanCheckField from "@/components/auth/HumanCheckField";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { HUMAN_CHECK_CANCELLED, useHumanCheck } from "@/lib/auth/useHumanCheck";
import { withNext } from "@/lib/safe-next-path";
import { CHAT_TEXT_BUTTON_CLASS } from "./shared";

/**
 * "Send code" for a member whose email isn't confirmed (docs/design/event-chat.md §5.2 join error, §5.7 closed bar):
 * sends a new confirmation code to their email, as /verify's "Resend code" does (Turnstile guards it), then "Enter the
 * code" goes to /verify, which comes back to `returnTo` once confirmed. Without their email (not known here), just
 * the way to /verify.
 */
export default function ConfirmEmailAction({ returnTo }: { returnTo: string }) {
  const auth = useOptionalAuth();
  const check = useHumanCheck("resend-code");
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const [checkShown, setCheckShown] = useState(false);
  const email = auth?.status === "signed-in" ? auth.email : undefined;
  const verifyHref = withNext("/verify", returnTo, email ? { email } : {});

  if (!auth?.configured || !email) {
    return (
      <Link href={verifyHref} className={CHAT_TEXT_BUTTON_CLASS}>
        Confirm your email
      </Link>
    );
  }
  const address = email;

  async function sendCode() {
    if (status === "sending" || !auth) return;
    setError(null);
    setStatus("sending");
    setCheckShown(true);
    try {
      const token = await check.getToken();
      if (token === HUMAN_CHECK_CANCELLED) return;
      await auth.resendConfirmationCode(address, token);
      setStatus("sent");
    } catch (err) {
      setStatus("idle");
      setError(err instanceof Error && err.message ? err.message : "Couldn’t send the code. Try again.");
    } finally {
      // Single use, either way.
      check.reset();
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-4">
        <button
          type="button"
          onClick={() => void sendCode()}
          aria-disabled={status === "sending" ? true : undefined}
          className={`${CHAT_TEXT_BUTTON_CLASS} aria-disabled:opacity-60`}
        >
          {status === "sending" ? "Sending…" : status === "sent" ? "Send a new code" : "Send code"}
        </button>
        {status === "sent" && (
          <Link href={verifyHref} className={CHAT_TEXT_BUTTON_CLASS}>
            Enter the code
          </Link>
        )}
      </div>
      {/* Always mounted, so the message is announced when it arrives. */}
      <p role="status" className="body-s text-muted empty:hidden">
        {status === "sent" ? `We’ve sent a code to ${address}.` : ""}
      </p>
      {error && (
        <p role="alert" className="body-s text-danger">
          {error}
        </p>
      )}
      {checkShown && <HumanCheckField check={check} compact />}
    </div>
  );
}
