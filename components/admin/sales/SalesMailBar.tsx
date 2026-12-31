"use client";

import { useEffect, useRef, useState } from "react";
import { Notice } from "@/components/ui/Section";
import Sheet from "@/components/ui/Sheet";
import { answerSalesFound, disconnectSalesMailbox, startSalesMailbox } from "@/lib/api/sales";
import { useAuth } from "@/lib/auth/AuthContext";
import { salesDay, TRACK_LABELS, type SalesMailStatus } from "@/lib/sales";
import { actionErrorText } from "../action-error";
import { adminButtonClass, adminTextButtonClass, T } from "../admin-ui";
import { useSalesOnly } from "../sales-access";
import { EmailText } from "./sales-parts";
import { clockText } from "./sales-text";

const TIME = new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export type MailSheet = "gmail" | "found";
interface MailProps {
  mail: SalesMailStatus;
  onOpen: (sheet: MailSheet) => void;
}

const isBroken = (box: SalesMailStatus["mailboxes"][number]) => box.problem === "reconnect";
/** Whether a mailbox can't be read, or hasn't been for a while: Gmail settings is then beside the notice saying so. */
const hasTrouble = (mail: SalesMailStatus) => mail.mailboxes.some((box) => isBroken(box) || box.stale);

/** Above Today's queue: people Claude found, and anything wrong with the Gmail link. Nothing when all is well. */
export function SalesMailAlerts({ mail, onOpen }: MailProps) {
  const broken = mail.mailboxes.filter(isBroken);
  const stale = mail.mailboxes.filter((box) => box.stale);
  if (!hasTrouble(mail) && !mail.sortingDownSince && mail.found.length === 0) return null;

  return (
    <div className="flex flex-col items-start gap-4">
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
      {mail.sortingDownSince && (
        <Notice tone="danger">
          {`Claude hasn’t been able to sum up emails since ${TIME.format(new Date(mail.sortingDownSince))}. Read new replies yourself, in case anyone asked us to stop.`}
        </Notice>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
        {mail.found.length > 0 && (
          <button type="button" className={adminButtonClass("outline")} onClick={() => onOpen("found")}>
            {`${mail.found.length} found in Gmail`}
          </button>
        )}
        {hasTrouble(mail) && (
          <button type="button" className={`${adminTextButtonClass} -ml-1`} onClick={() => onOpen("gmail")}>
            Gmail settings
          </button>
        )}
      </div>
    </div>
  );
}

/** Under Today's queue: when Gmail was last read, or the way to connect it. */
export function SalesMailFoot({ mail, today, onOpen }: MailProps & { today: string }) {
  if (hasTrouble(mail)) return null;
  if (mail.mailboxes.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p className={T.bodyS}>Connect Gmail and your emails show up here by themselves.</p>
        <button type="button" className={adminButtonClass("outline")} onClick={() => onOpen("gmail")}>
          Connect Gmail
        </button>
      </div>
    );
  }
  // The mailbox that's furthest behind: nothing here is older than it says.
  const checked = mail.mailboxes.map((box) => box.checkedAt ?? "").sort()[0];
  return (
    <div className="flex flex-wrap items-center gap-x-4">
      <p className={`${T.monoS} text-muted`}>
        {!checked ? "Reading your Gmail for the first time" : `Gmail last checked ${salesDay(checked) === today ? clockText(checked) : TIME.format(new Date(checked))}`}
      </p>
      <button type="button" className={adminTextButtonClass} onClick={() => onOpen("gmail")}>
        Gmail settings
      </button>
    </div>
  );
}

export function SalesMailSheets({ mail, open, onClose, onChanged }: { mail: SalesMailStatus; open: MailSheet | null; onClose: () => void; onChanged: () => void }) {
  const foundRef = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <Sheet open={open === "gmail"} onClose={onClose} title="Gmail" subtitle="Your sales emails and their replies show up here by themselves.">
        <GmailSettings mail={mail} onChanged={onChanged} />
      </Sheet>
      <Sheet open={open === "found"} onClose={onClose} title="Found in Gmail" titleRef={foundRef} subtitle="Claude thinks these were sales emails. Add the ones that were.">
        <FoundList mail={mail} onChanged={onChanged} onNoneLeft={() => foundRef.current?.focus()} />
      </Sheet>
    </>
  );
}

function GmailSettings({ mail, onChanged }: { mail: SalesMailStatus; onChanged: () => void }) {
  const { getAccessToken, userId } = useAuth();
  // The sales role disconnects only the mailboxes it linked (the API refuses the rest); an admin any.
  const salesOnly = useSalesOnly();
  const canDisconnect = (box: SalesMailStatus["mailboxes"][number]) => !salesOnly || (userId !== undefined && box.connectedBy === userId);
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
            <li key={box.id} className={`flex flex-col items-start rounded-card border border-surface-border px-4 pt-4 ${canDisconnect(box) ? "pb-2" : "pb-4"}`}>
              <p className={`w-full break-words ${T.bodySStrong}`}>
                <EmailText>{box.email}</EmailText>
              </p>
              <p className={`${T.bodyS} text-muted`}>
                {box.problem === "reconnect"
                  ? "Needs connecting again"
                  : box.problem === "failed"
                    ? "The last check didn’t finish. We’ll try again soon."
                    : box.checkedAt
                      ? `Last checked ${TIME.format(new Date(box.checkedAt))}`
                      : "Reading your emails for the first time"}
              </p>
              {canDisconnect(box) && (
                <button type="button" aria-disabled={busy || undefined} aria-label={`${sure === box.id ? "Press again to disconnect" : "Disconnect"} ${box.email}`} className={`${adminTextButtonClass} -ml-1`} onClick={() => disconnect(box)}>
                  {sure === box.id ? "Press again to disconnect" : "Disconnect"}
                </button>
              )}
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
      <button type="button" aria-disabled={busy || undefined} className={adminButtonClass("primary")} onClick={connect}>
        {mail.mailboxes.length === 0 ? "Connect Gmail" : mail.mailboxes.some((box) => box.problem === "reconnect") ? "Connect again" : "Connect another mailbox"}
      </button>
    </div>
  );
}

function FoundList({ mail, onChanged, onNoneLeft }: { mail: SalesMailStatus; onChanged: () => void; onNoneLeft: () => void }) {
  const { getAccessToken } = useAuth();
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const left = mail.found.filter((found) => !done.has(found.id));
  const listRef = useRef<HTMLUListElement>(null);
  /** Where the last one answered was: the one after it is there now. */
  const [answered, setAnswered] = useState<{ index: number } | null>(null);
  const noneLeft = useRef(onNoneLeft);
  useEffect(() => {
    noneLeft.current = onNoneLeft;
  });
  // Its buttons have gone: on to the next, or the last when it was the last itself.
  useEffect(() => {
    if (!answered) return;
    const titles = listRef.current?.querySelectorAll<HTMLElement>("h3") ?? [];
    if (titles.length > 0) titles[Math.min(answered.index, titles.length - 1)].focus();
    else noneLeft.current();
  }, [answered]);

  async function answer(found: SalesMailStatus["found"][number], add: boolean) {
    if (busy) return;
    setBusy(found.id);
    setMessage(null);
    try {
      await answerSalesFound(found.id, add ? found.track : null, getAccessToken);
      setDone((ids) => new Set(ids).add(found.id));
      setAnswered({ index: left.indexOf(found) });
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
      <ul ref={listRef} className="flex flex-col gap-4">
        {left.map((found) => {
          const title = found.org || found.name || found.email;
          return (
            <li key={found.id} className="flex flex-col gap-3 rounded-card border border-surface-border p-4">
              <div className="flex flex-col gap-1">
                <h3 tabIndex={-1} className={`break-words outline-offset-2 ${T.bodySStrong}`}>
                  {title}
                </h3>
                {title !== found.email && (
                  <p className={`break-words ${T.bodyS} text-muted`}>
                    <EmailText>{found.email}</EmailText>
                  </p>
                )}
                {found.foundIn && (
                  <p className={`break-words ${T.bodyS} text-muted`}>
                    Found in <EmailText>{found.foundIn}</EmailText>
                  </p>
                )}
                {found.summary && <p className={`break-words ${T.bodyS}`}>{found.summary}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <button type="button" aria-disabled={busy !== null || undefined} aria-label={`Add to ${TRACK_LABELS[found.track].toLowerCase()}: ${title}`} className={adminButtonClass("outline")} onClick={() => answer(found, true)}>
                  {`Add to ${TRACK_LABELS[found.track].toLowerCase()}`}
                </button>
                <button type="button" aria-disabled={busy !== null || undefined} aria-label={`Not sales: ${title}`} className={adminTextButtonClass} onClick={() => answer(found, false)}>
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
