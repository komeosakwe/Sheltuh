"use client";

import Link from "next/link";
import type { FormEvent, ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import AdultCheckbox from "@/components/whos-going/AdultCheckbox";
import DisplayNameField from "@/components/whos-going/DisplayNameField";
import { useOptInFields, type OptInResult } from "@/components/whos-going/useOptInFields";
import { EVENT_CHAT_RULES } from "@/lib/event-chat-rules";
import { chatDate } from "@/lib/event-chat-view";
import { initialsFor } from "@/lib/initials";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import ChatSheet from "./ChatSheet";

/** Who they'll show as: their profile's name, the host's organiser name, or no profile yet (the create fields). */
export type JoinIdentity =
  | { kind: "profile"; displayName: string }
  | { kind: "host"; displayName: string }
  | { kind: "none" }
  /** Not known (their profile couldn't be read): the row is left out; the API still checks. */
  | { kind: "unknown" };

const linkClass = "inline-flex min-h-11 items-center underline underline-offset-4 hover:decoration-2";

/**
 * "Join the chat" (docs/design/event-chat.md §5.2): who they'll show as, the community rules they accept by joining
 * (EVENT_CHAT_RULES, the API's own list), who can hide what, when the chat closes and is deleted, then the orange
 * Join chat. Without a profile, Who's Going's create fields (a display name and the 18+ tick) take the "You'll show
 * as" row's place, and Join chat creates the profile first. Never disabled: a missing name or tick shows its field
 * error. `error`: why the last try failed (an alert above the button).
 */
export default function JoinDialog({
  open,
  onClose,
  eventTitle,
  eventStartsAt,
  timeZone = PLATFORM_TIME_ZONE,
  postingClosesAt,
  deletesAt,
  identity,
  busy,
  error,
  errorAction,
  onJoin,
  onCreateAndJoin,
}: {
  open: boolean;
  onClose: () => void;
  eventTitle: string;
  eventStartsAt?: string;
  timeZone?: string;
  postingClosesAt: string;
  deletesAt: string;
  identity: JoinIdentity;
  busy: boolean;
  error: string | null;
  /** Under the error: what to do about it (Send code for an unconfirmed email). */
  errorAction?: ReactNode;
  onJoin: () => void;
  onCreateAndJoin: (displayName: string) => Promise<OptInResult>;
}) {
  const now = new Date();
  return (
    <ChatSheet open={open} onClose={onClose} title="Join the chat" titleId="join-chat-title">
      {open && (
        <JoinForm
          eventTitle={eventTitle}
          when={eventStartsAt ? chatDate(eventStartsAt, now, timeZone) : null}
          closes={chatDate(postingClosesAt, now, timeZone)}
          deletes={chatDate(deletesAt, now, timeZone)}
          identity={identity}
          busy={busy}
          error={error}
          errorAction={errorAction}
          onJoin={onJoin}
          onCreateAndJoin={onCreateAndJoin}
        />
      )}
    </ChatSheet>
  );
}

function JoinForm({
  eventTitle,
  when,
  closes,
  deletes,
  identity,
  busy,
  error,
  errorAction,
  onJoin,
  onCreateAndJoin,
}: {
  eventTitle: string;
  when: string | null;
  closes: string;
  deletes: string;
  identity: JoinIdentity;
  busy: boolean;
  error: string | null;
  errorAction?: ReactNode;
  onJoin: () => void;
  onCreateAndJoin: (displayName: string) => Promise<OptInResult>;
}) {
  const fields = useOptInFields(onCreateAndJoin);
  const creating = identity.kind === "none";
  const working = busy || fields.busy;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (creating) return void fields.handleSubmit(event);
    event.preventDefault();
    if (!working) onJoin();
  }

  return (
    <form noValidate aria-busy={working} onSubmit={handleSubmit} className="flex flex-col">
      <p className="-mt-3 font-mono text-sm leading-5 text-muted">
        {eventTitle}
        {when && ` · ${when}`}
      </p>

      <div className="mt-6 flex flex-col gap-2">
        {creating ? (
          <>
            <p className="eyebrow text-muted">You&rsquo;ll show as</p>
            <div className="flex flex-col gap-5">
              <DisplayNameField id="chat-join-name" {...fields.name} />
              <AdultCheckbox id="chat-join-adult" {...fields.adult} />
            </div>
          </>
        ) : identity.kind === "unknown" ? null : (
          <>
            <p className="eyebrow text-muted">You&rsquo;ll show as</p>
            <div className="flex min-h-12 items-center gap-3">
              <span aria-hidden="true" className="label-tag flex size-10 shrink-0 items-center justify-center rounded-control bg-surface">
                {initialsFor(identity.displayName)}
              </span>
              <span className="body-m min-w-0 flex-1 font-semibold break-words">{identity.displayName}</span>
              {identity.kind === "profile" && (
                <Link href="/profile" className={`${linkClass} label-tag`}>
                  Change<span className="sr-only"> your display name</span>
                </Link>
              )}
            </div>
          </>
        )}
      </div>

      <div className="mt-6 flex flex-col gap-2">
        <p id="chat-join-rules" className="eyebrow text-muted">
          Community rules
        </p>
        <ol aria-labelledby="chat-join-rules" className="flex flex-col">
          {EVENT_CHAT_RULES.map((rule, index) => (
            <li key={rule} className="flex gap-2 border-surface-border py-2 first:pt-0 not-first:border-t">
              <span aria-hidden="true" className="w-6 shrink-0 font-mono text-sm leading-6 text-muted">
                {index + 1}
              </span>
              <span className="body-m">{rule}</span>
            </li>
          ))}
        </ol>
      </div>

      <p className="body-s mt-4 text-muted">
        The host and Sheltüh can hide messages and photos. Others see your display name, never your email or ticket.
      </p>
      <p className="body-s mt-2 text-muted">
        Chat is read-only from {closes} and deleted on {deletes}.
      </p>
      <p className="body-s mt-1 flex flex-wrap gap-x-4">
        <Link href="/terms" className={linkClass}>
          Terms of Use
        </Link>
        <Link href="/privacy#messages" className={linkClass}>
          Privacy Policy
        </Link>
      </p>

      {(error || fields.message) && (
        <p role="alert" className="body-s mt-4 text-danger">
          {error ?? fields.message}
        </p>
      )}
      {error && errorAction && <div className="mt-1">{errorAction}</div>}
      <Button type="submit" variant="signal" size="lg" busy={working} className="mt-6 w-full">
        {working ? "Joining…" : "Join chat"}
      </Button>
    </form>
  );
}
