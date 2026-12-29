"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { fieldClass } from "@/components/ui/Field";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import type { GetToken } from "@/lib/api/client";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { validateMessage } from "@/lib/message-text";
import MessageField from "./MessageField";
import SessionExpiredNotice from "./SessionExpiredNotice";

/** What the thread reports back after trying to send. */
export type SendOutcome =
  | { ok: true }
  | { ok: false; fieldError: string }
  | { ok: false; message: string }
  /** Signed out underneath the page: sign in again in place, keeping the draft. */
  | { ok: false; session: true }
  /** The conversation has gone: the thread swaps this composer out and handles focus itself. */
  | { ok: false; gone: true };

type Problem = { kind: "message"; message: string } | { kind: "session" };

/** Over a draft the thread refused because the member's request is still waiting for a reply. */
export const UNSENT_MESSAGE = "Your message wasn’t sent.";

/**
 * The message box at the foot of a conversation. `mode`:
 * - `reply`: an ordinary message.
 * - `accept`: replying to a request, which accepts it.
 * - `waiting`: the member's own request is waiting for a reply, so they
 *   can't send more: just `waitingNote` saying so, with no box or Send that
 *   can't be used (minimalism audit, messages #6). A draft a 409 refused is
 *   said not sent and kept above it, read-only.
 *
 * One row that grows with the text (capped, so it never fills a phone
 * screen), and a short visible label with the person's name for screen
 * readers. After a send, focus stays in (or returns to) the box. A field
 * error is announced if focus is already in the box (Ctrl/Cmd+Enter),
 * otherwise focus moves to the box and reads it; any other failure takes
 * focus itself. An expired session signs in again right here. The draft is
 * always kept. `onSend` gets the token getter to send with: bound to the
 * account that wrote the draft (lib/auth/useAccountOwner.ts), so a change of
 * account after the check below is refused as an expired session.
 */
export default function Composer({
  otherName,
  mode,
  waitingNote,
  onSend,
  returnTo,
}: {
  otherName: string;
  mode: "reply" | "accept" | "waiting";
  waitingNote?: string;
  onSend: (body: string, getToken: GetToken) => Promise<SendOutcome>;
  returnTo: string;
}) {
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<{ text: string; announced: boolean } | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const problemRef = useRef<HTMLDivElement>(null);
  // The waiting note, which takes the focus a refused send would give the problem (the box has gone with it).
  const waitingRef = useRef<HTMLParagraphElement>(null);
  // Applied once the render that shows the error (or clears the box) has committed.
  const pendingFocus = useRef<"input" | "problem" | null>(null);
  const waiting = mode === "waiting";
  // Whose draft this is (captured while signed in), for the expired-session sign-in.
  const { owner, otherAccount, getOwnerToken } = useAccountOwner();

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    // Consumed only once its element exists: an earlier render's effects can run first.
    const element = target === "problem" ? (problemRef.current ?? waitingRef.current) : inputRef.current;
    if (!element) return;
    pendingFocus.current = null;
    if (!(element instanceof HTMLTextAreaElement && element.disabled)) element.focus();
  });

  function showFieldError(message: string) {
    const inBox = document.activeElement === inputRef.current;
    setFieldError({ text: message, announced: inBox });
    if (!inBox) pendingFocus.current = "input";
  }

  async function send() {
    if (busy || waiting) return;
    setProblem(null);
    const invalid = validateMessage(text);
    if (invalid) {
      showFieldError(invalid);
      return;
    }
    setFieldError(null);
    if (otherAccount) {
      // Signed in as someone else by now (another tab): never send this as them.
      setProblem({ kind: "session" });
      pendingFocus.current = "problem";
      return;
    }
    setBusy(true);
    const outcome = await onSend(text.trim(), getOwnerToken);
    setBusy(false);
    if (outcome.ok) {
      setText("");
      pendingFocus.current = "input";
    } else if ("gone" in outcome) {
      // The thread replaces this composer.
    } else if ("fieldError" in outcome) {
      showFieldError(outcome.fieldError);
    } else if ("session" in outcome) {
      setProblem({ kind: "session" });
      pendingFocus.current = "problem";
    } else {
      setProblem({ kind: "message", message: outcome.message });
      pendingFocus.current = "problem";
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void send();
  }

  const label =
    mode === "accept" ? (
      <>
        Reply <span className="sr-only">to {otherName}</span> to accept
      </>
    ) : (
      <>
        Message <span className="sr-only">{otherName}</span>
      </>
    );

  if (waiting) {
    // A send refused because their request is still waiting (a 409, from another tab or a stale page) leaves the
    // member's words: said not sent (focus lands on it) and kept, read-only, to copy for later. No box or Send that
    // can't be used.
    const unsent = text.trim() !== "";
    return (
      <div className="flex flex-col gap-2">
        {unsent && (
          <>
            <div ref={problemRef} tabIndex={-1} className="outline-offset-2">
              <ActionErrorNotice message={UNSENT_MESSAGE} returnTo={returnTo} announce={false} />
            </div>
            <label htmlFor="composer-unsent" className="sr-only">
              Your unsent message
            </label>
            <textarea
              id="composer-unsent"
              readOnly
              value={text}
              rows={3}
              className={`${fieldClass} max-h-40 w-full resize-none rounded-control border-transparent bg-surface px-5 py-3 sm:text-sm`}
            />
          </>
        )}
        <p ref={waitingRef} id="composer-waiting" tabIndex={-1} className="text-sm leading-5 outline-offset-2">
          {waitingNote}
        </p>
      </div>
    );
  }

  return (
    <form noValidate aria-busy={busy} onSubmit={handleSubmit} className="flex flex-col gap-2">
      {problem?.kind === "message" && (
        <div ref={problemRef} tabIndex={-1} className="outline-offset-2">
          <ActionErrorNotice message={problem.message} returnTo={returnTo} announce={false} />
        </div>
      )}
      {problem?.kind === "session" && (
        <SessionExpiredNotice
          what="message"
          owner={owner}
          noticeRef={problemRef}
          onSignedIn={() => {
            setProblem(null);
            pendingFocus.current = "input";
          }}
        />
      )}
      <MessageField
        id="composer-message"
        label={label}
        value={text}
        onChange={(value) => {
          setText(value);
          if (fieldError) setFieldError(null);
        }}
        error={fieldError?.text}
        errorAnnounced={fieldError?.announced}
        rows={1}
        autoGrow
        filled
        labelHidden
        placeholder={mode === "accept" ? "Reply to accept…" : "Write a message…"}
        inputRef={inputRef}
        onSubmitShortcut={() => void send()}
        trailing={
          // busy, not disabled: focus stays on the button through the send. Orange, as Latte's
          // Messages frames draw Send (Label/Tag), and 44px at every width: the field beside it is 44px from 640px.
          <Button type="submit" variant="signal" size="sm" busy={busy} className="label-tag min-h-11 shrink-0 px-5">
            {busy ? "Sending…" : "Send"}
          </Button>
        }
      />
    </form>
  );
}
