"use client";

import { useEffect, useRef, useState } from "react";
import { Notice } from "@/components/ui/Section";
import { hasGap, isScheduledEmail, salesAddresses, type SalesActivity, type SalesAddress, type SalesCard } from "@/lib/sales";
import { gmailComposeUrl, gmailSearchUrl, hasConversation, salesEmail, STOP_LINE } from "@/lib/sales-emails";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import { useTyped, type OnTyped } from "./SalesDiscard";
import SalesField, { fieldProps } from "./SalesField";
import SalesSchedule from "./SalesSchedule";
import { EmailText } from "./sales-parts";
import { datedText } from "./sales-text";

const SENDER_KEY = "sheltuh-sales-sender";
function savedSender(): string {
  try {
    return localStorage.getItem(SENDER_KEY) ?? "";
  } catch {
    return "";
  }
}

interface EmailWords {
  subject: string;
  body: string;
}

/** An email somebody has started, and how far they got. */
export interface EmailDraft extends EmailWords {
  /** The subject or the email isn't as it was filled in. */
  typed: boolean;
  sender: string;
  source: string;
  /** The address it's to: their main one unless another was chosen. */
  to: string;
  /** Gmail has been opened with it. */
  opened: boolean;
  /** How many they'd had by then: another since means this one has gone. */
  emails: number;
  /** What it answers: whether they'd replied, and when they last did if nothing has happened since. */
  replied: boolean;
  repliedAt: string | null;
  /** What was typed before they replied, to go back to. */
  earlier?: EmailWords;
}

const lastReply = ({ latest }: SalesActivity) => (latest?.kind === "reply" ? latest.at : null);
/** Whether they've replied since it was started. */
function isAnswered(draft: EmailDraft, activity: SalesActivity): boolean {
  const reply = lastReply(activity);
  return (activity.replied && !draft.replied) || (reply !== null && (draft.repliedAt === null || Date.parse(reply) > Date.parse(draft.repliedAt)));
}

/** The email to go on with: what was kept, or a new one when that has been sent or they've replied since. */
function draftFor(person: SalesCard, kept: EmailDraft | undefined): EmailDraft {
  const { activity } = person;
  const fresh: EmailDraft = {
    ...salesEmail(person, activity, savedSender()),
    typed: false,
    sender: savedSender(),
    source: "",
    to: person.email,
    opened: false,
    emails: activity.emails,
    replied: activity.replied,
    repliedAt: lastReply(activity),
  };
  if (!kept || (kept.emails !== activity.emails && kept.opened)) return fresh;
  // One that isn't theirs any more goes back to the main one.
  const to = salesAddresses(person).some(({ email }) => email === kept.to) ? kept.to : person.email;
  if (kept.emails === activity.emails && !isAnswered(kept, activity)) return to === kept.to ? kept : { ...kept, to };
  return { ...fresh, to, sender: kept.sender, source: kept.source, earlier: kept.typed ? { subject: kept.subject, body: kept.body } : kept.earlier };
}

type Field = "subject" | "body" | "sender" | "source";

/** The email, ready to change. Gmail opens with it filled in, or it's scheduled for a day; nothing is sent from here. */
export default function SalesEmailWriter({
  person,
  today,
  busy,
  kept,
  onDraft,
  onTyped,
  onSource,
  onSent,
  onSchedule,
}: {
  person: SalesCard;
  today: string;
  busy: boolean;
  /** What was typed before the record was closed. */
  kept: EmailDraft | undefined;
  onDraft: (draft: EmailDraft | null) => void;
  onTyped: OnTyped;
  /** Where the address it's to was found, saved against that address. */
  onSource: (source: string, to: SalesAddress & { main: boolean }) => Promise<boolean>;
  onSent: () => Promise<boolean>;
  /** To write it on a later day instead; left out for someone who can't have one scheduled (canScheduleEmail). */
  onSchedule?: (day: string) => Promise<boolean>;
}) {
  const inThread = hasConversation(person.activity);
  const [draft, setDraft] = useState(() => draftFor(person, kept));
  // They've replied, or an email has gone, while this was open.
  const now = busy ? draft : draftFor(person, draft);
  if (now !== draft) setDraft(now);
  useTyped("email", draft.typed, onTyped);
  const { sender, source, opened, earlier } = draft;
  const addresses = salesAddresses(person);
  const to = addresses.find(({ email }) => email === draft.to) ?? addresses[0];
  const [askSender] = useState(() => !savedSender());
  // Asked for an address that had no source when this opened, and still asked once it's saved, so the field doesn't jump away.
  const [noSource] = useState(() => new Set(addresses.filter(({ emailSource }) => !emailSource).map(({ email }) => email)));
  const askSource = noSource.has(to.email);
  const [wrong, setWrong] = useState<{ field: Field; text: string } | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const formRef = useRef<HTMLElement>(null);
  const sentRef = useRef<HTMLButtonElement>(null);
  const laterRef = useRef<HTMLButtonElement>(null);
  const [scheduling, setScheduling] = useState(false);
  const change = (changes: Partial<EmailDraft>) => {
    const next = { ...draft, ...changes };
    setDraft(next);
    onDraft(next);
  };

  /** Back to what was typed before they replied. Anything typed since can be gone back to the same way. */
  function goBackTo({ subject, body }: EmailWords) {
    setWrong(null);
    change({ subject, body, typed: true, opened: false, earlier: draft.typed ? { subject: draft.subject, body: draft.body } : undefined });
    formRef.current?.querySelector<HTMLElement>("#sales-body")?.focus();
  }

  // The button that opened Gmail has gone: on to the one for afterwards.
  const [openings, setOpenings] = useState(0);
  useEffect(() => {
    if (openings > 0) sentRef.current?.focus();
  }, [openings]);

  function refuse(field: Field, text: string) {
    setWrong({ field, text });
    formRef.current?.querySelector<HTMLElement>(`#sales-${field}`)?.focus();
  }

  async function openGmail() {
    setWrong(null);
    setCopyFailed(false);
    const name = sender.trim();
    if (askSource && !to.emailSource && !source.trim()) return refuse("source", "Say where you found their email first.");
    const email = { ...draft, body: name ? draft.body.replaceAll("[your name]", name) : draft.body };
    const gaps = "Fill in or delete the parts in [brackets] first.";
    if (!inThread && hasGap(email.subject)) return refuse("subject", gaps);
    if (hasGap(email.body)) return askSender && !hasGap(email.body.replaceAll("[your name]", "")) ? refuse("sender", "Enter your name first.") : refuse("body", gaps);
    if (!/\b(stop|unsubscribe)\b/i.test(email.body)) {
      return refuse("body", `Keep a line saying how to stop these emails, like: ${STOP_LINE}`);
    }
    // Opened before anything is awaited, or the browser blocks it as a pop-up.
    const copied = inThread ? navigator.clipboard?.writeText(email.body).then(() => true, () => false) : undefined;
    window.open(inThread ? gmailSearchUrl(to.email) : gmailComposeUrl(to.email, email), "_blank", "noopener,noreferrer");
    change({ body: email.body, opened: true });
    if (!opened) setOpenings((n) => n + 1);
    if (inThread && !(await copied)) setCopyFailed(true);
    try {
      if (name) localStorage.setItem(SENDER_KEY, name);
    } catch {
      // Private browsing: they type it again next time.
    }
    if (askSource && !to.emailSource) await onSource(source.trim(), to);
  }

  const error = (field: Field) => (wrong?.field === field ? wrong.text : undefined);

  return (
    <section ref={formRef} aria-label={`Email to ${to.email}`} className="flex flex-col gap-4">
      {addresses.length > 1 ? (
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className={`mb-1 ${T.bodySStrong}`}>Send to</legend>
          {addresses.map((address) => (
            <label key={address.id} className={`flex min-h-11 min-w-0 cursor-pointer items-center gap-3 ${T.bodyS}`}>
              <input
                type="radio"
                name="sales-to"
                value={address.email}
                checked={address.email === to.email}
                disabled={opened}
                onChange={() => change({ to: address.email })}
                className="size-5 shrink-0 accent-foreground"
              />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                <span className={T.bodySStrong}>{recipientName(person, address)}</span>
                <span className="text-muted">
                  {" "}
                  <EmailText>{address.email}</EmailText>
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <p className={`break-words ${T.bodyS} text-muted`}>
          To <EmailText>{to.email}</EmailText>
        </p>
      )}
      {!inThread && (
        <SalesField id="sales-subject" label="Subject" error={error("subject")}>
          <input {...fieldProps("sales-subject", error("subject"))} value={draft.subject} onChange={(e) => change({ subject: e.target.value, typed: true })} className={adminInputClass} />
        </SalesField>
      )}
      <SalesField id="sales-body" label="Email" error={error("body")}>
        <textarea
          {...fieldProps("sales-body", error("body"))}
          rows={12}
          value={draft.body}
          onChange={(e) => change({ body: e.target.value, typed: true })}
          className={`${adminInputClass} resize-y`}
        />
      </SalesField>
      {earlier && (
        <button type="button" className={`${adminTextButtonClass} -my-2 -ml-1 self-start`} onClick={() => goBackTo(earlier)}>
          Use your earlier draft
        </button>
      )}
      {askSender && (
        <SalesField id="sales-sender" label="Your name, for the sign-off" error={error("sender")}>
          <input {...fieldProps("sales-sender", error("sender"))} value={sender} maxLength={100} autoComplete="given-name" onChange={(e) => change({ sender: e.target.value })} className={adminInputClass} />
        </SalesField>
      )}
      {askSource && (
        <SalesField id="sales-source" label="Where did you find their email?" error={error("source")}>
          <input
            {...fieldProps("sales-source", error("source"))}
            value={source}
            maxLength={500}
            placeholder="Their website’s contact page"
            onChange={(e) => change({ source: e.target.value })}
            className={adminInputClass}
          />
        </SalesField>
      )}
      {copyFailed && (
        <Notice tone="danger" role="alert">
          Couldn’t copy the email. Select it above and copy it yourself.
        </Notice>
      )}
      {opened ? (
        <>
          <p role="status" className={T.bodyS}>
            {inThread
              ? "Your emails with them opened in a new tab. Paste this in as a reply, send it, then press the button below."
              : "Gmail opened in a new tab. Once you’ve sent it, press the button below."}
          </p>
          <button
            type="button"
            ref={sentRef}
            aria-disabled={busy || undefined}
            className={adminButtonClass("primary")}
            onClick={async () => {
              if (await onSent()) onDraft(null);
            }}
          >
            I’ve sent it
          </button>
          <button type="button" className={`${adminTextButtonClass} -ml-1 self-start`} onClick={openGmail}>
            Open Gmail again
          </button>
        </>
      ) : (
        <>
          <button type="button" className={adminButtonClass("primary")} onClick={openGmail}>
            {inThread ? "Copy and open Gmail" : "Open in Gmail"}
          </button>
          {onSchedule &&
            (scheduling ? (
              <SalesSchedule
                today={today}
                day={isScheduledEmail(person) ? person.nextDate : null}
                busy={busy}
                hint={scheduleHint(person, draft.typed, today)}
                onTyped={onTyped}
                onSave={(day) => void onSchedule(day)}
                onCancel={() => {
                  setScheduling(false);
                  requestAnimationFrame(() => laterRef.current?.focus());
                }}
              />
            ) : (
              <button type="button" ref={laterRef} className={`${adminTextButtonClass} -my-2 -ml-1 self-start`} onClick={() => setScheduling(true)}>
                Schedule for later
              </button>
            ))}
        </>
      )}
    </section>
  );
}

/** Who an address reaches, as it's chosen: "Sam · CEO" for their main one, its own name for another. */
function recipientName(person: SalesCard, { main, label }: SalesAddress & { main: boolean }): string {
  if (!main) return label || "Other email";
  return [person.name, label].filter(Boolean).join(" · ") || "Main email";
}

/** What scheduling does, and what it doesn't keep. */
function scheduleHint(person: SalesCard, typed: boolean, today: string): string {
  return [
    "Nothing is sent. On that day they’ll be in Today with an email ready.",
    typed && "Your changes to this one are kept only while this page is open.",
    person.nextDate && !isScheduledEmail(person) && `This replaces the reminder for ${datedText(person.nextDate, today)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
