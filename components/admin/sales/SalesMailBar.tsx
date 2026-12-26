"use client";

import { useState } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { answerSalesFound, disconnectSalesMailbox, startSalesMailbox } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import { emailCounts, TRACK_LABELS, type SalesBoard, type SalesMailStatus } from "@/lib/sales";
import { actionErrorText } from "../action-error";
import { adminButtonClass, adminTextButtonClass, T } from "../admin-ui";

const TIME = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** The line above the columns: sales emails sent and replies, and the Gmail link when it's switched on. */
export default function SalesMailBar({ board, today, onChanged }: { board: SalesBoard; today: string; onChanged: () => void }) {
  const [open, setOpen] = useState<"gmail" | "found" | null>(null);
  const { mail } = board;
  const counts = emailCounts(board.log, today);
  const broken = mail?.mailboxes.filter((box) => box.problem === "reconnect") ?? [];
  const stale = mail?.mailboxes.filter((box) => box.stale) ?? [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <p className={T.bodyM}>
          <strong className="font-medium">{`${counts.week} sales ${counts.week === 1 ? "email" : "emails"} this week`}</strong>
          {` · ${counts.today} today · ${counts.replies} ${counts.replies === 1 ? "reply" : "replies"}`}
        </p>
        {mail && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 md:ml-auto">
            {mail.found.length > 0 && (
              <button type="button" className={adminButtonClass("outline")} onClick={() => setOpen("found")}>
                {`${mail.found.length} found in Gmail`}
              </button>
            )}
            <button
              type="button"
              className={mail.mailboxes.length === 0 ? adminButtonClass("outline") : adminTextButtonClass}
              onClick={() => setOpen("gmail")}
            >
              {mail.mailboxes.length === 0 ? "Connect Gmail" : "Gmail settings"}
            </button>
          </div>
        )}
      </div>
      {broken.length > 0 && (
        <Notice tone="danger">{`We can’t read ${broken.map((box) => box.email).join(" or ")} any more. Open Gmail settings and connect it again.`}</Notice>
      )}
      {stale.map((box) => (
        <Notice key={box.id} tone="danger">
          {box.checkedAt
            ? `We last finished checking ${box.email} on ${TIME.format(new Date(box.checkedAt))}. Newer emails may be missing here.`
            : `We haven’t been able to read ${box.email} yet. We’ll keep trying.`}
        </Notice>
      ))}
      {mail?.sortingDownSince && (
        <Notice tone="danger">
          {`Claude hasn’t been able to sum up emails since ${TIME.format(new Date(mail.sortingDownSince))}. Read new replies yourself, in case anyone asked us to stop.`}
        </Notice>
      )}
      {mail && (
        <>
          <Sheet open={open === "gmail"} onClose={() => setOpen(null)} title="Gmail" subtitle="Your sales emails and their replies show up here by themselves.">
            <GmailSettings mail={mail} onChanged={onChanged} />
          </Sheet>
          <Sheet
            open={open === "found"}
            onClose={() => setOpen(null)}
            title="Found in Gmail"
            subtitle="Claude thinks these were sales emails. Add the ones that were."
          >
            <FoundList mail={mail} onChanged={onChanged} />
          </Sheet>
        </>
      )}
    </div>
  );
}

function GmailSettings({ mail, onChanged }: { mail: SalesMailStatus; onChanged: () => void }) {
  const { getAccessToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState<string | null>(null);

  async function connect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      window.location.assign((await startSalesMailbox(getAccessToken)).url);
    } catch (err) {
      setError(actionErrorText(err, "Couldn’t open Google. Try again."));
      setBusy(false);
    }
  }

  async function disconnect({ id, email }: SalesMailStatus["mailboxes"][number]) {
    if (busy) return;
    if (sure !== id) return setSure(id);
    setBusy(true);
    setError(null);
    setLeft(null);
    try {
      const { revoked } = await disconnectSalesMailbox(id, getAccessToken);
      if (!revoked) setLeft(email);
      onChanged();
    } catch (err) {
      setError(actionErrorText(err, "Couldn’t disconnect it. Try again."));
    } finally {
      setBusy(false);
      setSure(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {mail.mailboxes.length > 0 && (
        <ul className="flex flex-col gap-4">
          {mail.mailboxes.map((box) => (
            <li key={box.id} className="flex flex-col items-start rounded-control border border-surface-border px-4 pt-4 pb-2">
              <p className={`w-full break-words ${T.bodySStrong}`}>{box.email}</p>
              <p className={`${T.bodyS} text-muted`}>
                {box.problem === "reconnect"
                  ? "Needs connecting again"
                  : box.problem === "failed"
                    ? "The last check didn’t finish. We’ll try again soon."
                    : box.checkedAt
                      ? `Last checked ${TIME.format(new Date(box.checkedAt))}`
                      : "Reading your emails for the first time"}
              </p>
              <button type="button" disabled={busy} aria-label={`${sure === box.id ? "Press again to disconnect" : "Disconnect"} ${box.email}`} className={`${adminTextButtonClass} -ml-1`} onClick={() => disconnect(box)}>
                {sure === box.id ? "Press again to disconnect" : "Disconnect"}
              </button>
            </li>
          ))}
        </ul>
      )}
      <ul className={`flex list-disc flex-col gap-2 pl-5 ${T.bodyS}`}>
        <li>We can only read. Nothing is sent, changed or deleted.</li>
        <li>
          {mail.sorting
            ? "Claude reads replies to sum them up, and the start of emails you send to find sales ones."
            : "Claude isn’t switched on yet, so replies show without a summary."}
        </li>
        <li>We keep the summary, not the email.</li>
      </ul>
      {left && (
        <Notice tone="danger" role="alert">
          {`We’ve stopped reading ${left}, but Google still lists our access. Sign in as ${left} and remove Sheltüh at `}
          <a href="https://myaccount.google.com/connections" target="_blank" rel="noreferrer" className="underline underline-offset-2">
            myaccount.google.com/connections
          </a>
          .
        </Notice>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <button type="button" disabled={busy} className={adminButtonClass("primary")} onClick={connect}>
        {mail.mailboxes.length === 0 ? "Connect Gmail" : mail.mailboxes.some((box) => box.problem === "reconnect") ? "Connect again" : "Connect another mailbox"}
      </button>
    </div>
  );
}

function FoundList({ mail, onChanged }: { mail: SalesMailStatus; onChanged: () => void }) {
  const { getAccessToken } = useAuth();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const left = mail.found.filter((found) => !done.has(found.id));

  async function answer(found: SalesMailStatus["found"][number], add: boolean) {
    if (busy) return;
    setBusy(found.id);
    setMessage(null);
    try {
      await answerSalesFound(found.id, add ? found.track : null, getAccessToken);
      setDone((ids) => new Set(ids).add(found.id));
      setMessage({ text: add ? `${found.org || found.name || found.email} added to ${TRACK_LABELS[found.track].toLowerCase()}.` : "Left out." });
      onChanged();
    } catch (err) {
      setMessage({ text: actionErrorText(err, "Couldn’t save that. Try again."), error: true });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div role="status" className="empty:hidden">
        {message && <Notice tone={message.error ? "danger" : "info"}>{message.text}</Notice>}
      </div>
      {left.length === 0 && <p className={T.bodyM}>That’s all of them.</p>}
      <ul className="flex flex-col gap-4">
        {left.map((found) => {
          const title = found.org || found.name || found.email;
          return (
            <li key={found.id} className="flex flex-col gap-3 rounded-control border border-surface-border p-4">
              <div className="flex flex-col gap-1">
                <h3 className={`break-words ${T.bodySStrong}`}>{title}</h3>
                {title !== found.email && <p className={`break-words ${T.bodyS} text-muted`}>{found.email}</p>}
                {found.summary && <p className={`break-words ${T.bodyS}`}>{found.summary}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" disabled={busy !== null} aria-label={`Add ${title} to ${TRACK_LABELS[found.track].toLowerCase()}`} className={adminButtonClass("outline")} onClick={() => answer(found, true)}>
                  {`Add to ${TRACK_LABELS[found.track].toLowerCase()}`}
                </button>
                <button type="button" disabled={busy !== null} aria-label={`Not sales: ${title}`} className={adminTextButtonClass} onClick={() => answer(found, false)}>
                  Not sales
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
