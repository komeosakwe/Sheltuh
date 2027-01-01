"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import MessageField from "@/components/messages/MessageField";
import SessionExpiredNotice from "@/components/messages/SessionExpiredNotice";
import { REPORT_REASONS } from "@/components/messages/shared";
import Toggle from "@/components/dashboard/ui/Toggle";
import { Button } from "@/components/ui/Button";
import type { EventChatMessage, ReportReason } from "@/lib/api/types";
import type { AccountRef } from "@/lib/auth/account";
import { endSentence } from "@/lib/display-name";
import { EVENT_CHAT_RULES } from "@/lib/event-chat-rules";
import ChatSheet from "./ChatSheet";

/** A report's details: up to this many characters (EventChatReportInput.details). */
export const REPORT_DETAILS_MAX = 1000;

/** What the sheet is showing (docs/design/event-chat.md §5.3, §5.8): one step at a time, the content swapping in place. */
export type ChatStep =
  | { kind: "delete"; message: EventChatMessage }
  | { kind: "block"; message: EventChatMessage }
  | { kind: "report"; message: EventChatMessage }
  | { kind: "reported"; message: EventChatMessage }
  | { kind: "timeout"; message: EventChatMessage }
  | { kind: "rules" }
  | { kind: "settings" }
  | { kind: "leave" };

/**
 * An action's answer: null when done (the owner moves on), the sentence to show in the sheet, or `SESSION_ENDED`
 * (sign in again right there; what they wrote stays).
 */
export const SESSION_ENDED = { session: true } as const;
export type StepResult = string | null | typeof SESSION_ENDED;

export type TimeoutChoice = "10m" | "1h" | "end";

export interface ChatStepHandlers {
  onDelete: (message: EventChatMessage) => Promise<StepResult>;
  onBlock: (message: EventChatMessage) => Promise<StepResult>;
  onReport: (message: EventChatMessage, reason: ReportReason, details: string | undefined) => Promise<StepResult>;
  onTimeout: (message: EventChatMessage, choice: TimeoutChoice) => Promise<StepResult>;
  onLeave: () => Promise<StepResult>;
  onSetEnabled: (enabled: boolean) => Promise<StepResult>;
  /** The host's "Photos on" (absent without an album). */
  onSetAlbumEnabled?: (enabled: boolean) => Promise<StepResult>;
  /** The step to go to next (Block after a report), or null to close. */
  go: (step: ChatStep | null) => void;
}

const titleId = "chat-step-title";
const solidWide = "w-full sm:w-auto";

/**
 * The chat's one sheet for steps: confirms (Delete, Block, Leave), Report and its done step, Time out, the rules,
 * and the host's Chat settings. Each step is mounted fresh, its title takes focus (ChatSheet), and an action's error
 * stays in the sheet as an alert.
 */
export default function ChatSteps({
  step,
  onClose,
  handlers,
  canBlockAfterReport,
  chatEnabled,
  chatLocked,
  album,
  endsLabel,
  owner,
}: {
  step: ChatStep | null;
  onClose: () => void;
  handlers: ChatStepHandlers;
  /** Offer "Block {name}" after reporting (never the host in their own event). */
  canBlockAfterReport: (message: EventChatMessage) => boolean;
  chatEnabled: boolean;
  chatLocked: boolean;
  /** The album's switch for the host's settings; absent without an album. */
  album?: { enabled: boolean; locked: boolean };
  /** "Until the event ends" is offered only while the event hasn't ended. */
  endsLabel: boolean;
  /** Whose report it is, for signing in again when the session has gone (lib/auth/useAccountOwner.ts). */
  owner?: AccountRef;
}) {
  const key = step ? `${step.kind}-${"message" in step ? step.message.messageId : ""}` : "none";
  return (
    <ChatSheet open={step !== null} onClose={onClose} title={step ? titleFor(step) : ""} titleId={titleId} step={key}>
      {step && (
        <StepBody
          key={key}
          step={step}
          handlers={handlers}
          onClose={onClose}
          canBlockAfterReport={canBlockAfterReport}
          chatEnabled={chatEnabled}
          chatLocked={chatLocked}
          album={album}
          endsLabel={endsLabel}
          owner={owner}
        />
      )}
    </ChatSheet>
  );
}

function name(message: EventChatMessage): string {
  return message.sender.displayName;
}

function titleFor(step: ChatStep): string {
  switch (step.kind) {
    case "delete":
      return "Delete this message?";
    case "block":
      return `Block ${name(step.message)}?`;
    case "report":
      return "Report message";
    case "reported":
      return "Thanks for reporting it";
    case "timeout":
      return `Time out ${name(step.message)}?`;
    case "rules":
      return "Community rules";
    case "settings":
      return "Chat settings";
    case "leave":
      return "Leave the chat?";
  }
}

export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState(false);
  async function run(action: () => Promise<StepResult>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setSession(false);
    const result = await action();
    setBusy(false);
    if (result !== null && typeof result === "object") setSession(true);
    else setError(result);
  }
  return { busy, error, session, clearSession: () => setSession(false), run };
}

export function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="body-s text-danger">
      {error}
    </p>
  ) : null;
}

function StepBody({
  step,
  handlers,
  onClose,
  canBlockAfterReport,
  chatEnabled,
  chatLocked,
  album,
  endsLabel,
  owner,
}: {
  step: ChatStep;
  handlers: ChatStepHandlers;
  onClose: () => void;
  canBlockAfterReport: (message: EventChatMessage) => boolean;
  chatEnabled: boolean;
  chatLocked: boolean;
  album?: { enabled: boolean; locked: boolean };
  endsLabel: boolean;
  owner?: AccountRef;
}) {
  const { busy, error, run } = useAction();
  switch (step.kind) {
    case "delete":
      return (
        <Confirm
          text="It’s removed for everyone."
          confirm="Delete"
          busyLabel="Deleting…"
          busy={busy}
          error={error}
          onConfirm={() => run(() => handlers.onDelete(step.message))}
          onCancel={onClose}
        />
      );
    case "block":
      return (
        <Confirm
          text="You won’t see each other’s messages or photos in any event chat. We won’t tell them."
          confirm="Block"
          busyLabel="Blocking…"
          busy={busy}
          error={error}
          onConfirm={() => run(() => handlers.onBlock(step.message))}
          onCancel={onClose}
        />
      );
    case "leave":
      return (
        <Confirm
          text="Your messages stay. You can join again while the chat is open."
          confirm="Leave"
          busyLabel="Leaving…"
          busy={busy}
          error={error}
          onConfirm={() => run(handlers.onLeave)}
          onCancel={onClose}
        />
      );
    case "report":
      return <ReportStep message={step.message} handlers={handlers} owner={owner} />;
    case "reported":
      return (
        <div className="flex flex-col gap-4">
          <p className="body-s">
            We&rsquo;ll review it.{canBlockAfterReport(step.message) ? ` You can also block ${endSentence(name(step.message))}` : ""}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {canBlockAfterReport(step.message) && (
              <Button variant="outline" size="lg" className={solidWide} onClick={() => handlers.go({ kind: "block", message: step.message })}>
                Block {name(step.message)}
              </Button>
            )}
            <Button variant="solid" size="lg" className={solidWide} onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      );
    case "timeout":
      return <TimeoutStep message={step.message} handlers={handlers} endsLabel={endsLabel} />;
    case "rules":
      return (
        <ol className="flex flex-col">
          {EVENT_CHAT_RULES.map((rule, index) => (
            <li key={rule} className="flex gap-2 border-surface-border py-2 first:pt-0 not-first:border-t">
              <span aria-hidden="true" className="w-6 shrink-0 font-mono text-sm leading-6 text-muted">
                {index + 1}
              </span>
              <span className="body-m">{rule}</span>
            </li>
          ))}
        </ol>
      );
    case "settings":
      return (
        <div className="flex flex-col">
          <SwitchRow
            id="chat-settings-on"
            label="Chat on"
            checked={chatEnabled}
            disabled={chatLocked}
            note={chatLocked ? "This chat is paused by Sheltüh." : undefined}
            onChange={handlers.onSetEnabled}
          />
          {album && handlers.onSetAlbumEnabled && (
            <SwitchRow
              id="chat-settings-photos"
              label="Photos on"
              checked={album.enabled}
              // Sheltüh's lock stops photos being switched on; they can still be switched off.
              disabled={album.locked && !album.enabled}
              onChange={handlers.onSetAlbumEnabled}
            />
          )}
        </div>
      );
  }
}

/**
 * A host's switch in a settings step ("Chat on", "Photos on"): a 56 row, applied at once with its own busy state and
 * a role-alert error on failure (docs/design/event-chat.md §5.3).
 */
export function SwitchRow({
  id,
  label,
  checked,
  disabled,
  note,
  onChange,
}: {
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
  /** Why it can't be changed, under it. */
  note?: string;
  onChange: (next: boolean) => Promise<StepResult>;
}) {
  const { busy, error, run } = useAction();
  return (
    <div className="flex flex-col gap-2 border-surface-border not-first:border-t">
      <div className="flex min-h-14 items-center justify-between gap-4">
        <span id={id} className="body-m font-semibold">
          {label}
        </span>
        <Toggle
          checked={checked}
          disabled={disabled}
          aria-labelledby={id}
          aria-busy={busy || undefined}
          aria-describedby={note ? `${id}-note` : undefined}
          onCheckedChange={(next) => {
            if (!busy) void run(() => onChange(next));
          }}
        />
      </div>
      {note && (
        <p id={`${id}-note`} className="body-s text-muted">
          {note}
        </p>
      )}
      <ErrorLine error={error} />
    </div>
  );
}

export function Confirm({
  text,
  confirm,
  busyLabel,
  busy,
  error,
  onConfirm,
  onCancel,
}: {
  text: string;
  confirm: string;
  busyLabel: string;
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <p className="body-s">{text}</p>
      <ErrorLine error={error} />
      <div className="flex flex-col gap-3 sm:flex-row">
        <Button variant="danger" size="lg" busy={busy} className={solidWide} onClick={onConfirm}>
          {busy ? busyLabel : confirm}
        </Button>
        <Button variant="outline" size="lg" busy={busy} className={solidWide} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

function ReportStep({ message, handlers, owner }: { message: EventChatMessage; handlers: ChatStepHandlers; owner?: AccountRef }) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const { busy, error, session, clearSession, run } = useAction();
  const noticeRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const focusSubmit = useRef(false);
  // The expired-session notice takes focus when it shows; once signed in again, Send report does.
  useEffect(() => {
    if (session) noticeRef.current?.focus();
  }, [session]);
  useEffect(() => {
    if (!focusSubmit.current || session) return;
    focusSubmit.current = false;
    submitRef.current?.focus();
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reason) {
      setReasonError("Choose a reason.");
      document.getElementById("chat-report-reason-0")?.focus();
      return;
    }
    void run(() => handlers.onReport(message, reason, details.trim() || undefined));
  }

  return (
    <form noValidate aria-busy={busy} onSubmit={handleSubmit} className="flex flex-col gap-4">
      <fieldset
        aria-describedby={reasonError ? "chat-report-reason-error" : undefined}
        aria-invalid={reasonError ? true : undefined}
        className="flex flex-col gap-1"
      >
        <legend className="mb-2 text-sm font-semibold">Why are you reporting it?</legend>
        {REPORT_REASONS.map((option, index) => (
          <label key={option.value} className="flex min-h-11 items-center gap-3 text-base sm:text-sm">
            <input
              id={`chat-report-reason-${index}`}
              type="radio"
              name="chat-report-reason"
              value={option.value}
              aria-describedby={reasonError ? "chat-report-reason-error" : undefined}
              checked={reason === option.value}
              onChange={() => {
                setReason(option.value);
                setReasonError(null);
              }}
              className="size-5 shrink-0"
            />
            {option.label}
          </label>
        ))}
        {reasonError && (
          <p id="chat-report-reason-error" className="text-sm text-danger error-icon">
            {reasonError}
          </p>
        )}
      </fieldset>
      <MessageField
        id="chat-report-details"
        label="Details (optional)"
        value={details}
        onChange={setDetails}
        rows={3}
        max={REPORT_DETAILS_MAX}
      />
      <p className="body-s text-muted">We won&rsquo;t tell {endSentence(name(message))} If someone is in danger, call 000.</p>
      <ErrorLine error={error} />
      {session && (
        <SessionExpiredNotice
          what="report"
          owner={owner}
          noticeRef={noticeRef}
          onSignedIn={() => {
            focusSubmit.current = true;
            clearSession();
          }}
        />
      )}
      <Button ref={submitRef} type="submit" variant="solid" size="lg" busy={busy} className="w-full">
        {busy ? "Sending…" : "Send report"}
      </Button>
    </form>
  );
}

function TimeoutStep({ message, handlers, endsLabel }: { message: EventChatMessage; handlers: ChatStepHandlers; endsLabel: boolean }) {
  const [choice, setChoice] = useState<TimeoutChoice>("10m");
  const { busy, error, run } = useAction();
  const options: { value: TimeoutChoice; label: string }[] = [
    { value: "10m", label: "10 minutes" },
    { value: "1h", label: "1 hour" },
    ...(endsLabel ? [{ value: "end" as const, label: "Until the event ends" }] : []),
  ];
  return (
    <form
      noValidate
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => handlers.onTimeout(message, choice));
      }}
      className="flex flex-col gap-4"
    >
      <p className="body-s">They can still read, but can&rsquo;t post in this chat.</p>
      <fieldset className="flex flex-col gap-1">
        <legend className="sr-only">How long</legend>
        {options.map((option) => (
          <label key={option.value} className="flex min-h-11 items-center gap-3 text-base sm:text-sm">
            <input
              type="radio"
              name="chat-timeout"
              value={option.value}
              checked={choice === option.value}
              onChange={() => setChoice(option.value)}
              className="size-5 shrink-0"
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      <ErrorLine error={error} />
      <Button type="submit" variant="solid" size="lg" busy={busy} className="w-full">
        {busy ? "Timing out…" : "Time out"}
      </Button>
    </form>
  );
}
