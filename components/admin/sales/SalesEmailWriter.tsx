"use client";

import { useState } from "react";
import { Notice } from "@/components/ui/Section";
import { hasGap, type SalesCard } from "@/lib/sales";
import { gmailComposeUrl, gmailSearchUrl, hasConversation, salesEmail, STOP_LINE } from "@/lib/sales-emails";
import { adminButtonClass, adminInputClass, adminTextButtonClass, T } from "../admin-ui";
import SalesField, { fieldProps } from "./SalesField";

const SENDER_KEY = "sheltuh-sales-sender";
function savedSender(): string {
  try {
    return localStorage.getItem(SENDER_KEY) ?? "";
  } catch {
    return "";
  }
}

/** The email, ready to change. Gmail opens with it filled in; nothing is sent from here. */
export default function SalesEmailWriter({
  person,
  busy,
  onSource,
  onSent,
}: {
  person: SalesCard;
  busy: boolean;
  onSource: (source: string) => Promise<boolean>;
  onSent: () => void;
}) {
  const inThread = hasConversation(person.activity);
  const [draft, setDraft] = useState(() => salesEmail(person, person.activity, savedSender()));
  const [sender, setSender] = useState(savedSender);
  const [askSender] = useState(() => !savedSender());
  const [source, setSource] = useState("");
  const [askSource] = useState(!person.emailSource);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(false);

  async function openGmail() {
    setError(null);
    const name = sender.trim();
    if (askSource && !person.emailSource && !source.trim()) return setError("Say where you found their email first.");
    const email = name ? { ...draft, body: draft.body.replaceAll("[your name]", name) } : draft;
    if (hasGap(`${email.subject}\n${email.body}`)) return setError("Fill in or delete the parts in [brackets] first.");
    if (!/\b(stop|unsubscribe)\b/i.test(email.body)) {
      return setError(`Keep a line saying how to stop these emails, like: ${STOP_LINE}`);
    }
    // Opened before anything is awaited, or the browser blocks it as a pop-up.
    const copied = inThread ? navigator.clipboard?.writeText(email.body).then(() => true, () => false) : undefined;
    window.open(inThread ? gmailSearchUrl(person.email) : gmailComposeUrl(person.email, email), "_blank", "noopener,noreferrer");
    setDraft(email);
    setOpened(true);
    if (inThread && !(await copied)) setError("Couldn’t copy the email. Select it above and copy it yourself.");
    try {
      if (name) localStorage.setItem(SENDER_KEY, name);
    } catch {
      // Private browsing: they type it again next time.
    }
    if (askSource && !person.emailSource) await onSource(source.trim());
  }

  return (
    <section aria-label={`Email to ${person.email}`} className="flex flex-col gap-4">
      <p className={`break-words ${T.bodyS} text-muted`}>{`To ${person.email}`}</p>
      {!inThread && (
        <SalesField id="sales-subject" label="Subject">
          <input {...fieldProps("sales-subject")} value={draft.subject} onChange={(e) => setDraft({ ...draft, subject: e.target.value })} className={adminInputClass} />
        </SalesField>
      )}
      <SalesField id="sales-body" label="Email">
        <textarea
          {...fieldProps("sales-body")}
          rows={12}
          value={draft.body}
          onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          className={`${adminInputClass} resize-y`}
        />
      </SalesField>
      {askSender && (
        <SalesField id="sales-sender" label="Your name, for the sign-off">
          <input {...fieldProps("sales-sender")} value={sender} maxLength={100} autoComplete="given-name" onChange={(e) => setSender(e.target.value)} className={adminInputClass} />
        </SalesField>
      )}
      {askSource && (
        <SalesField id="sales-source" label="Where did you find their email?">
          <input
            {...fieldProps("sales-source")}
            value={source}
            maxLength={500}
            placeholder="Their website’s contact page"
            onChange={(e) => setSource(e.target.value)}
            className={adminInputClass}
          />
        </SalesField>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {opened ? (
        <>
          <p role="status" className={T.bodyS}>
            {inThread
              ? "Your emails with them opened in a new tab. Paste this in as a reply, send it, then press the button below."
              : "Gmail opened in a new tab. Once you’ve sent it, press the button below."}
          </p>
          <button type="button" disabled={busy} className={adminButtonClass("primary")} onClick={onSent}>
            I’ve sent it
          </button>
          <button type="button" className={`${adminTextButtonClass} self-start`} onClick={openGmail}>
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
