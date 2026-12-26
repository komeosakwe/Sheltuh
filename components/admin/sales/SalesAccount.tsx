"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Notice } from "@/components/ui/Section";
import { adminListOrganisers } from "@/lib/api/admin";
import type { AdminOrganiserRecord } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import type { SalesCard } from "@/lib/sales";
import { adminListHref } from "../admin-list-url";
import { AdminSearch, adminTextButtonClass, T } from "../admin-ui";
import { datedText, salesErrorText } from "./sales-text";

const RESULTS = 5;
const TYPING_MS = 300;

/**
 * Their account on Sheltüh (docs/design/sales-crm.md §7.5): which organiser
 * they are, and totals from it. Never a buyer or an order.
 */
export default function SalesAccount({ person, today, onLink }: { person: SalesCard; today: string; onLink: (organiserId: string | null) => Promise<string | null> }) {
  const [linking, setLinking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const { account } = person;

  async function link(organiserId: string | null) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const problem = await onLink(organiserId);
    setBusy(false);
    setError(problem);
    if (problem) return;
    setLinking(false);
    // The button pressed has gone.
    headingRef.current?.focus();
  }
  const unlink = (
    <button type="button" disabled={busy} className={`${adminTextButtonClass} disabled:opacity-50`} onClick={() => link(null)}>
      Unlink
    </button>
  );

  return (
    <section aria-labelledby="sales-account" className="flex flex-col gap-2 border-t border-surface-border pt-6">
      <h3 id="sales-account" ref={headingRef} tabIndex={-1} className={`outline-offset-2 ${T.h4}`}>
        Sheltüh account
      </h3>
      {account ? (
        account.approved ? (
          <>
            <p className={`break-words ${T.bodySStrong}`}>{account.name}</p>
            <p className={T.monoS}>
              {`${account.liveEvents.toLocaleString("en-AU")} live ${account.liveEvents === 1 ? "event" : "events"} · ${account.ticketsSold.toLocaleString("en-AU")} ${account.ticketsSold === 1 ? "ticket" : "tickets"} sold`}
            </p>
            <p className={T.monoS}>{account.nextEventOn ? `Next event ${datedText(account.nextEventOn, today)}` : "No event coming up"}</p>
            <div className="-ml-1 flex flex-wrap gap-x-4">
              <Link href={adminListHref("/admin/organisers", { status: "approved", q: account.name })} className={adminTextButtonClass}>
                Open organiser
              </Link>
              {unlink}
            </div>
          </>
        ) : (
          <>
            <p className={T.bodyS}>This account is closed.</p>
            <div className="-ml-1">{unlink}</div>
          </>
        )
      ) : linking ? (
        <FindOrganiser start={person.org || person.name || person.email} busy={busy} onChoose={link} onCancel={() => setLinking(false)} />
      ) : (
        <>
          <p className={T.bodyS}>Not linked yet.</p>
          <button type="button" className={`${adminTextButtonClass} -ml-1 self-start`} onClick={() => setLinking(true)}>
            Link their account
          </button>
        </>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
    </section>
  );
}

type Found = { q: string; organisers: AdminOrganiserRecord[] } | { q: string; error: string };

/** Approved organisers, searched as you type and already searched for who they are. */
function FindOrganiser({ start, busy, onChoose, onCancel }: { start: string; busy: boolean; onChoose: (organiserId: string) => void; onCancel: () => void }) {
  const { getAccessToken } = useAuth();
  const [query, setQuery] = useState(start);
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const q = query.trim();

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    if (!q) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      adminListOrganisers({ status: "approved", q, limit: RESULTS }, getAccessToken).then(
        ({ items }) => !cancelled && setFound({ q, organisers: items }),
        (err: unknown) => !cancelled && setFound({ q, error: salesErrorText(err, "Couldn’t search. Try again.") }),
      );
    }, TYPING_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, attempt, getAccessToken]);

  const organisers = q && found && "organisers" in found ? found.organisers : [];
  const searching = q !== "" && found?.q !== q;
  return (
    <div className="flex flex-col gap-2">
      <AdminSearch
        formLabel="Find an organiser"
        inputId="sales-organiser"
        label="Find an organiser"
        value={query}
        inputRef={inputRef}
        maxLength={100}
        onChange={setQuery}
        onSubmit={(event) => {
          event.preventDefault();
          setAttempt((n) => n + 1);
        }}
      />
      {q && found && "error" in found && !searching && (
        <div className="flex flex-col items-start">
          <Notice tone="danger" role="alert">
            {found.error}
          </Notice>
          <button type="button" className={adminTextButtonClass} onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      <p role="status" className={`${T.bodyS} text-muted empty:hidden`}>
        {searching ? "Searching…" : q && found && "organisers" in found ? (organisers.length === 0 ? "No organiser found. Try another name." : `${organisers.length} found. Press one to link it.`) : ""}
      </p>
      <ul className="flex flex-col">
        {organisers.map(({ organiserId, displayName, contactEmail }) => (
          <li key={organiserId} className="border-b border-surface-border last:border-b-0">
            <button type="button" disabled={busy} onClick={() => onChoose(organiserId)} className="flex min-h-12 w-full flex-col justify-center gap-1 rounded-control px-1 py-2 text-left hover:bg-hover disabled:opacity-50">
              <span className={`break-words ${T.bodySStrong}`}>{displayName}</span>{" "}
              <span className="text-xs leading-[1.3] [overflow-wrap:anywhere] text-muted">{contactEmail}</span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className={`${adminTextButtonClass} -ml-1 self-start`} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}
