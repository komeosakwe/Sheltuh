"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import ChatSheet from "@/components/event-chat/ChatSheet";
import { Confirm, ErrorLine, REPORT_DETAILS_MAX, SESSION_ENDED, SwitchRow, useAction, type StepResult } from "@/components/event-chat/ChatSteps";
import MessageField from "@/components/messages/MessageField";
import SessionExpiredNotice from "@/components/messages/SessionExpiredNotice";
import { Button } from "@/components/ui/Button";
import { EVENT_PHOTO_REPORT_REASONS, type EventPhoto, type PhotoReportReason } from "@/lib/api/types";
import type { AccountRef } from "@/lib/auth/account";
import { endSentence } from "@/lib/display-name";
import { EVENT_CHAT_RULES } from "@/lib/event-chat-rules";

export { SESSION_ENDED };

/** What the album's sheet is showing (docs/design/event-chat.md §5.11): one step at a time, swapping in place. */
export type PhotoStep =
  | { kind: "report"; photo: EventPhoto }
  | { kind: "reported"; photo: EventPhoto; hidden: boolean }
  | { kind: "block"; photo: EventPhoto }
  | { kind: "delete"; photo: EventPhoto }
  | { kind: "settings" }
  | { kind: "rules" };

export interface PhotoStepHandlers {
  onReport: (photo: EventPhoto, reason: PhotoReportReason, details: string | undefined) => Promise<StepResult>;
  onDelete: (photo: EventPhoto) => Promise<StepResult>;
  /** Blocks who added it (after reporting it). */
  onBlock: (photo: EventPhoto) => Promise<StepResult>;
  /** Moves to another step (Block after a report). */
  go: (step: PhotoStep) => void;
  /** Offer "Block {name}" after reporting: never the host (in their own event), nor yourself. */
  canBlockAfterReport: (photo: EventPhoto) => boolean;
  onSetAlbumEnabled: (enabled: boolean) => Promise<StepResult>;
}

const titleId = "photo-step-title";

function titleFor(step: PhotoStep): string {
  switch (step.kind) {
    case "report":
      return "Report photo";
    case "reported":
      return "Thanks for reporting it";
    case "block":
      return `Block ${step.photo.uploader.displayName}?`;
    case "delete":
      return "Delete this photo?";
    case "settings":
      return "Album settings";
    case "rules":
      return "Community rules";
  }
}

/**
 * The album's one sheet (ChatSheet, as the chat's steps): Report photo and its done step (which offers to block who
 * added it, never the host), Block, Delete this photo?, the host's Album settings ("Photos on") and the rules. Each step is mounted fresh and its title takes focus; an action's
 * error stays in the sheet as an alert.
 */
export default function PhotoSteps({
  step,
  onClose,
  handlers,
  album,
  owner,
}: {
  step: PhotoStep | null;
  onClose: () => void;
  handlers: PhotoStepHandlers;
  album: { enabled: boolean; locked: boolean };
  owner?: AccountRef;
}) {
  const key = step ? `${step.kind}-${"photo" in step ? step.photo.photoId : ""}` : "none";
  return (
    <ChatSheet open={step !== null} onClose={onClose} title={step ? titleFor(step) : ""} titleId={titleId} step={key}>
      {step && <StepBody key={key} step={step} handlers={handlers} onClose={onClose} album={album} owner={owner} />}
    </ChatSheet>
  );
}

function StepBody({
  step,
  handlers,
  onClose,
  album,
  owner,
}: {
  step: PhotoStep;
  handlers: PhotoStepHandlers;
  onClose: () => void;
  album: { enabled: boolean; locked: boolean };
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
          onConfirm={() => run(() => handlers.onDelete(step.photo))}
          onCancel={onClose}
        />
      );
    case "report":
      return <ReportStep photo={step.photo} handlers={handlers} owner={owner} />;
    case "reported": {
      const canBlock = handlers.canBlockAfterReport(step.photo);
      const name = step.photo.uploader.displayName;
      return (
        <div className="flex flex-col gap-4">
          <p className="body-s">
            {step.hidden ? "Thanks. The photo is hidden while we review it." : "We’ll review it."}
            {canBlock ? ` You can also block ${endSentence(name)}` : ""}
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {canBlock && (
              <Button variant="outline" size="lg" className="w-full sm:w-auto" onClick={() => handlers.go({ kind: "block", photo: step.photo })}>
                Block {name}
              </Button>
            )}
            <Button variant="solid" size="lg" className="w-full sm:w-auto" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      );
    }
    case "block":
      return (
        <Confirm
          text="You won’t see each other’s messages or photos in any event chat. We won’t tell them."
          confirm="Block"
          busyLabel="Blocking…"
          busy={busy}
          error={error}
          onConfirm={() => run(() => handlers.onBlock(step.photo))}
          onCancel={onClose}
        />
      );
    case "settings":
      return (
        <div className="flex flex-col">
          <SwitchRow
            id="album-settings-on"
            label="Photos on"
            checked={album.enabled}
            disabled={album.locked && !album.enabled}
            note={album.locked ? "This chat is paused by Sheltüh, so photos can’t be switched on." : undefined}
            onChange={handlers.onSetAlbumEnabled}
          />
          <p className="body-s text-muted">When it’s off, people in the chat can’t see or add photos. You still can.</p>
        </div>
      );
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
  }
}

function ReportStep({ photo, handlers, owner }: { photo: EventPhoto; handlers: PhotoStepHandlers; owner?: AccountRef }) {
  const [reason, setReason] = useState<PhotoReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const { busy, error, session, clearSession, run } = useAction();
  const noticeRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const focusSubmit = useRef(false);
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
      document.getElementById("photo-report-reason-0")?.focus();
      return;
    }
    void run(() => handlers.onReport(photo, reason, details.trim() || undefined));
  }

  const who = photo.fromYou ? null : photo.uploader.displayName;
  return (
    <form noValidate aria-busy={busy} onSubmit={handleSubmit} className="flex flex-col gap-4">
      <fieldset
        aria-describedby={reasonError ? "photo-report-reason-error" : undefined}
        aria-invalid={reasonError ? true : undefined}
        className="flex flex-col gap-1"
      >
        <legend className="mb-2 text-sm font-semibold">Why are you reporting it?</legend>
        {EVENT_PHOTO_REPORT_REASONS.map((option, index) => (
          <label key={option.value} className="flex min-h-11 items-center gap-3 text-base sm:text-sm">
            <input
              id={`photo-report-reason-${index}`}
              type="radio"
              name="photo-report-reason"
              value={option.value}
              aria-describedby={reasonError ? "photo-report-reason-error" : undefined}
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
          <p id="photo-report-reason-error" className="text-sm text-danger error-icon">
            {reasonError}
          </p>
        )}
      </fieldset>
      <MessageField id="photo-report-details" label="Details (optional)" value={details} onChange={setDetails} rows={3} max={REPORT_DETAILS_MAX} />
      <p className="body-s text-muted">
        {who ? <>We won&rsquo;t tell {endSentence(who)} </> : null}If someone is in danger, call 000.
      </p>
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
