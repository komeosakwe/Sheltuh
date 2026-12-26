"use client";

import { useEffect, useRef, useState } from "react";
import { Notice } from "@/components/ui/Section";
import { hasGap, type SalesCard } from "@/lib/sales";
import { gmailComposeUrl, gmailSearchUrl, hasConversation, salesEmail, STOP_LINE } from "@/lib/sales-emails";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import SalesField, { fieldProps } from "./SalesField";
import { EmailText } from "./sales-parts";

const SENDER_KEY = "sheltuh-sales-sender";
function savedSender(): string {
  try {
    return localStorage.getItem(SENDER_KEY) ?? "";
  } catch {
    return "";
  }
}

/** An email somebody has started, and how far they got. */
export interface EmailDraft {
  subject: string;
  body: string;
  sender: string;
  source: string;
  /** Gmail has been opened with it. */
  opened: boolean;
  /** How many they'd had by then: another since means this one has gone. */
  emails: number;
}

type Field = "subject" | "body" | "sender" | "source";

/** The email, ready to change. Gmail opens with it filled in; nothing is sent from here. */
export default function SalesEmailWriter({
  person,
  busy,
  kept,
  onDraft,
  onSource,
  onSent,
}: {
  person: SalesCard;
  busy: boolean;
  /** What was typed before the record was closed. */
  kept: EmailDraft | undefined;
  onDraft: (draft: EmailDraft | null) => void;
  onSource: (source: string) => Promise<boolean>;
  onSent: () => Promise<boolean>;
}) {
  const inThread = hasConversation(person.activity);
  const { emails } = person.activity;
  const [draft, setDraft] = useState<EmailDraft>(() =>
    kept?.emails === emails ? kept : { ...salesEmail(person, person.activity, savedSender()), sender: savedSender(), source: "", opened: false, emails },
  );
  const { sender, source, opened } = draft;
  const [askSender] = useState(() => !savedSender());
  const [askSource] = useState(!person.emailSource);
  const [wrong, setWrong] = useState<{ field: Field; text: string } | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const formRef = useRef<HTMLElement>(null);
  const sentRef = useRef<HTMLButtonElement>(null);
  const change = (changes: Partial<EmailDraft>) => {
    const next = { ...draft, ...changes };
    setDraft(next);
    onDraft(next);
  };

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
    if (askSource && !person.emailSource && !source.trim()) return refuse("source", "Say where you found their email first.");
    const email = { ...draft, body: name ? draft.body.replaceAll("[your name]", name) : draft.body };
    const gaps = "Fill in or delete the parts in [brackets] first.";
    if (!inThread && hasGap(email.subject)) return refuse("subject", gaps);
    if (hasGap(email.body)) return askSender && !hasGap(email.body.replaceAll("[your name]", "")) ? refuse("sender", "Enter your name first.") : refuse("body", gaps);
    if (!/\b(stop|unsubscribe)\b/i.test(email.body)) {
      return refuse("body", `Keep a line saying how to stop these emails, like: ${STOP_LINE}`);
    }
    // Opened before anything is awaited, or the browser blocks it as a pop-up.
    const copied = inThread ? navigator.clipboard?.writeText(email.body).then(() => true, () => false) : undefined;
    window.open(inThread ? gmailSearchUrl(person.email) : gmailComposeUrl(person.email, email), "_blank", "noopener,noreferrer");
    change({ body: email.body, opened: true });
    if (!opened) setOpenings((n) => n + 1);
    if (inThread && !(await copied)) setCopyFailed(true);
    try {
      if (name) localStorage.setItem(SENDER_KEY, name);
    } catch {
      // Private browsing: they type it again next time.
    }
    if (askSource && !person.emailSource) await onSource(source.trim());
  }

  const error = (field: Field) => (wrong?.field === field ? wrong.text : undefined);

  return (
    <section ref={formRef} aria-label={`Email to ${person.email}`} className="flex flex-col gap-4">
      <p className={`break-words ${T.bodyS} text-muted`}>
        To <EmailText>{person.email}</EmailText>
      </p>
      {!inThread && (
        <SalesField id="sales-subject" label="Subject" error={error("subject")}>
          <input {...fieldProps("sales-subject", error("subject"))} value={draft.subject} onChange={(e) => change({ subject: e.target.value })} className={adminInputClass} />
        </SalesField>
      )}
      <SalesField id="sales-body" label="Email" error={error("body")}>
        <textarea
          {...fieldProps("sales-body", error("body"))}
          rows={12}
          value={draft.body}
          onChange={(e) => change({ body: e.target.value })}
          className={`${adminInputClass} resize-y`}
        />
      </SalesField>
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
        <button type="button" className={adminButtonClass("primary")} onClick={openGmail}>
          {inThread ? "Copy and open Gmail" : "Open in Gmail"}
        </button>
      )}
    </section>
  );
}
