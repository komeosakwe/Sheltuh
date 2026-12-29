"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { adminChangeOrderEmail, adminListEmailJobs, adminResendEmailJob } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import {
  ADMIN_EMAIL_CHANGE_REASON,
  type AdminEmailJob,
  type AdminOrderEmailChange,
  type AdminOrderEmailChangeResult,
  type EmailJobStatus,
} from "@/lib/api/types";
import { buyerEmailError } from "@/lib/buyer-email";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAdminSummary } from "@/components/admin/AdminSummaryProvider";
import { adminListHref, useStatusParam } from "@/components/admin/admin-list-url";
import { TICKET_TRANSFERS_HREF } from "@/components/admin/AdminSubNav";
import { formatMessageTime } from "@/lib/format";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { CheckIcon } from "@/components/dashboard/ui/icons";
import { cachedDateTimeFormat, PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { SendIcon } from "./admin-icons";
import { AdminChip, AdminChips, AdminEmpty, AdminSearch, AdminSectionHead, adminFieldButtonClass, adminInputClass, T } from "./admin-ui";

/** Each filter's label (what's happening to the emails in it) and its list's heading. */
const STATUSES: { value: EmailJobStatus; label: string; heading: string }[] = [
  { value: "failed", label: "Failed", heading: "Failed ticket emails" },
  { value: "pending", label: "Retrying automatically", heading: "Ticket emails retrying automatically" },
  { value: "sending", label: "Sending now", heading: "Ticket emails sending now" },
  { value: "sent", label: "Sent", heading: "Sent ticket emails" },
];

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: AdminEmailJob[]; nextCursor?: string };

/** An order's short reference as typed: 8 hex characters, with or without "#" (the API takes either). */
const REFERENCE = /^#?([0-9a-f]{8})$/i;

/** The reason's length, as the API checks it. */
const { min: REASON_MIN, max: REASON_MAX } = ADMIN_EMAIL_CHANGE_REASON;

function errorText(err: unknown, fallback: string) {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 ? err.message : fallback;
}

/**
 * /admin/emails: ticket emails by delivery status, with a manual resend.
 * Orders appear by their short reference and a masked address only. The
 * filter is kept in `?status=`. "Find an order" shows one order's ticket
 * email by its reference, in any status, where support can change the
 * order's email (with a reason) and see its change history.
 */
export default function EmailOutbox() {
  const auth = useAuth();
  const adminSummary = useAdminSummary();
  const getToken = auth.getAccessToken;
  const [status, setStatus] = useStatusParam("/admin/emails", STATUSES, "failed");
  const [attempt, setAttempt] = useState(0);
  // The order reference being looked at ("#7C1F2E0A"), instead of a status's list.
  const [reference, setReference] = useState<string | null>(null);
  const [typedReference, setTypedReference] = useState("");
  const [referenceError, setReferenceError] = useState<string | null>(null);
  const referenceInputRef = useRef<HTMLInputElement>(null);
  // Each time a list is shown (a status, or an order found by reference), a new generation, even when it's one
  // shown before (A, then B, then A again, however the URL or the form got there): an answer started for an
  // earlier showing (a change, a resend, Load more) then never updates, announces in or moves focus in this one.
  const view = reference ?? status;
  const [shown, setShown] = useState({ view, generation: 0 });
  if (shown.view !== view) setShown({ view, generation: shown.generation + 1 });
  const generation = shown.view === view ? shown.generation : shown.generation + 1;
  const key = `${view}#${generation}#${attempt}`;
  // The key on screen now, for an answer to check against the key it was started under.
  const currentKey = useRef(key);
  useEffect(() => {
    currentKey.current = key;
  });
  const [result, setResult] = useState<{ key: string; state: LoadState } | null>(null);
  const state: LoadState = result?.key === key ? result.state : { status: "loading" };
  // Load more's busy state and error, for the list (key) it was started on: another list shows neither.
  const [more, setMore] = useState<{ key: string; loading: boolean; error: string | null }>({ key: "", loading: false, error: null });
  const loadingMore = more.key === key && more.loading;
  const moreError = more.key === key ? more.error : null;
  const [announcement, setAnnouncement] = useState("");
  // How many are sending now, for the chip and the summary sentence: the Sending now list's length when it fits
  // on one page (no count API), null until it's in or when it doesn't.
  const [sendingNow, setSendingNow] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    adminListEmailJobs("sending", getToken).then(
      (page) => {
        if (!cancelled) setSendingNow(page.nextCursor ? null : page.items.length);
      },
      () => {
        if (!cancelled) setSendingNow(null);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [getToken, key]);
  // Where focus goes once a resent email has left the list (its button,
  // which had focus, is gone): an element id, applied after the re-render.
  const focusAfterRemoval = useRef<string | null>(null);

  useEffect(() => {
    if (!focusAfterRemoval.current) return;
    const element = document.getElementById(focusAfterRemoval.current);
    if (!element) return; // Not rendered yet: an earlier render's effects can run first.
    focusAfterRemoval.current = null;
    element.focus();
  });

  useEffect(() => {
    let cancelled = false;
    (reference ? adminListEmailJobs(status, getToken, undefined, reference) : adminListEmailJobs(status, getToken)).then(
      (page) => {
        if (cancelled) return;
        setResult({ key, state: { status: "ready", items: page.items, nextCursor: page.nextCursor } });
        // Find's answer, said once it's in (the list's heading already names the order).
        if (reference) {
          setAnnouncement(page.items.length > 0 ? `Found order ${reference}.` : `No ticket email for order ${reference}.`);
        }
      },
      (err: unknown) => {
        if (!cancelled) setResult({ key, state: { status: "error", message: errorText(err, "Couldn’t load emails.") } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [status, reference, getToken, key]);

  /**
   * A job the API has just answered with (after a resend or an email change):
   * still in this view (one order's, found by reference, stays whatever its
   * status; a status list keeps the jobs with its status), it's updated in
   * place and `said`, with focus on `focusInPlace` if given; otherwise (a
   * failed email is now retrying) it leaves the list, `said` with where it's
   * gone, and focus moves to the next email (or the previous one, or the list
   * heading when none are left).
   */
  function jobUpdated(job: AdminEmailJob, said: string, focusInPlace?: string, submittedId: string = job.jobId) {
    adminSummary?.refresh(); // The hub's and sub-nav's failed count.
    // Started under a list that's no longer the one shown (even if it's the same one shown again): its loaded
    // answer is newer, so this one doesn't touch it, say anything or move focus.
    if (currentKey.current !== key) return;
    if (reference || job.status === status) {
      setResult((current) =>
        current && current.key === key && current.state.status === "ready"
          ? {
              key,
              // The row acted on (by the id it was submitted with: a purge may have replaced its job) becomes the
              // job as it is now.
              state: { ...current.state, items: current.state.items.map((j) => (j.jobId === submittedId ? job : j)) },
            }
          : current,
      );
      if (focusInPlace) focusAfterRemoval.current = focusInPlace;
      setAnnouncement(said);
      return;
    }
    const label = STATUSES.find((s) => s.value === job.status)?.label ?? job.status;
    if (state.status === "ready") {
      const index = state.items.findIndex((j) => j.jobId === submittedId);
      const neighbour = state.items[index + 1] ?? state.items[index - 1];
      focusAfterRemoval.current = neighbour && neighbour.jobId !== submittedId ? jobHeadingId(neighbour) : "emails-heading";
    }
    setResult((current) =>
      current && current.key === key && current.state.status === "ready"
        ? { key, state: { ...current.state, items: current.state.items.filter((j) => j.jobId !== submittedId) } }
        : current,
    );
    setAnnouncement(`${said} It’s moved to ${label}.`);
  }

  function resent(job: AdminEmailJob) {
    jobUpdated(job, `Resending the email for order ${job.orderReference}.`);
  }

  /**
   * After an email change: the job (with its history) as the API has it now, and said; focus on its heading (the
   * form, which had it, is gone), or the next email's when it has left this status's list.
   */
  function emailChanged({ result, job }: AdminOrderEmailChangeResult, submittedId: string) {
    jobUpdated(
      job,
      result === "changed"
        ? `Email changed for order ${job.orderReference}. The tickets are being sent to the new address.`
        : `That’s already the email for order ${job.orderReference}. Nothing changed.`,
      jobHeadingId(job),
      submittedId,
    );
  }

  function findOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const match = REFERENCE.exec(typedReference.trim());
    if (!match) {
      setReferenceError("Enter the 8-character reference, like #7C1F2E0A.");
      referenceInputRef.current?.focus();
      return;
    }
    setReferenceError(null);
    setAnnouncement("");
    const next = `#${match[1].toUpperCase()}`;
    // The same order again: look it up again (it may have changed), and say so again.
    if (next === reference) setAttempt((n) => n + 1);
    else setReference(next);
  }

  function clearReference() {
    setReference(null);
    setTypedReference("");
    setReferenceError(null);
    setAnnouncement("");
    referenceInputRef.current?.focus();
  }

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor || loadingMore) return;
    const startedOn = key;
    // Only the list it was started on: its busy state and error are that list's.
    const settle = (error: string | null) =>
      setMore((current) => (current.key === startedOn ? { key: startedOn, loading: false, error } : current));
    setMore({ key: startedOn, loading: true, error: null });
    try {
      // The same list it continues: a status's, or one order's (found by reference).
      const page = reference
        ? await adminListEmailJobs(status, getToken, state.nextCursor, reference)
        : await adminListEmailJobs(status, getToken, state.nextCursor);
      const known = new Set(state.items.map((j) => j.jobId));
      // Only onto the list it was loaded for: another filter may be showing by now.
      setResult((current) =>
        current && current.key === key && current.state.status === "ready"
          ? {
              key,
              state: {
                status: "ready",
                items: [...current.state.items, ...page.items.filter((j) => !known.has(j.jobId))],
                nextCursor: page.nextCursor,
              },
            }
          : current,
      );
      settle(null);
    } catch (err) {
      settle(errorText(err, "Couldn’t load more emails."));
    }
  }

  const current = reference
    ? `Ticket email for order ${reference}`
    : (STATUSES.find((s) => s.value === status)?.heading ?? status);
  const summary = adminSummary?.summary ?? null;
  const counts: Partial<Record<EmailJobStatus, number>> = {
    ...(summary ? { failed: summary.emailsFailed.count, pending: summary.emailsRetrying.count } : {}),
    ...(sendingNow !== null ? { sending: sendingNow } : {}),
  };
  const items = state.status === "ready" ? state.items : [];

  return (
    // The storyline's spacing: the sentence 24 under the intro (the page puts 40 there), the chips 32 under it,
    // then 48 between the chips, the search and the list.
    <div className="flex flex-col gap-8 md:gap-12">
      <div className="flex flex-col gap-6 md:-mt-4 md:gap-8">
        <EmailStory failed={counts.failed ?? null} retrying={counts.pending ?? null} sending={sendingNow} />

        <AdminChips label="Show emails">
        {STATUSES.map((s) => (
          <AdminChip
            key={s.value}
            pressed={!reference && status === s.value}
            count={counts[s.value] ?? null}
            onClick={() => {
              setReference(null);
              setReferenceError(null);
              setStatus(s.value);
              setAnnouncement("");
            }}
          >
            {s.label}
          </AdminChip>
        ))}
        </AdminChips>
      </div>

      <div className="flex flex-col gap-2">
        <AdminSearch
          formLabel="Find an order"
          inputId="email-order-reference"
          label="Find an order by reference"
          submitLabel="Find"
          inputRef={referenceInputRef}
          value={typedReference}
          onChange={(value) => {
            setTypedReference(value);
            setReferenceError(null);
          }}
          onSubmit={findOrder}
          maxLength={20}
          error={referenceError}
          trailing={
            reference ? (
              <button type="button" className={adminFieldButtonClass} onClick={clearReference}>
                Clear
              </button>
            ) : null
          }
        />
        {reference && (
          <p className={T.bodyS}>
            <Link
              href={adminListHref(TICKET_TRANSFERS_HREF, { reference })}
              className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 hover:decoration-2"
            >
              Tickets sent on from order {reference}
            </Link>
          </p>
        )}
      </div>

      <section
        aria-labelledby="emails-heading"
        aria-busy={state.status === "loading" ? true : undefined}
        className="flex flex-col gap-6"
      >
        <AdminSectionHead
          id="emails-heading"
          title={current}
          count={reference ? null : (counts[status] ?? (state.status === "ready" ? items.length : null))}
          more={!reference && counts[status] === undefined && state.status === "ready" && Boolean(state.nextCursor)}
          note="Newest first"
        />

        {state.status === "loading" && <LoadingState text="Loading…" />}

        {state.status === "error" && (
          <div className="flex flex-col items-start gap-3">
            <Notice tone="danger" role="alert">
              {state.message}
            </Notice>
            <Button variant="outline" size="sm" className="min-h-11" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        )}

        {state.status === "ready" && items.length === 0 && (
          <AdminEmpty
            title={reference ? `No ticket email for order ${reference}` : status === "failed" ? "Nothing has failed" : "None right now"}
          />
        )}

        {items.length > 0 && (
          <EmailTimeline
            jobs={items}
            render={(job) => (
              <EmailJobItem key={job.jobId} job={job} getToken={getToken} onResent={resent} onEmailChanged={emailChanged} />
            )}
          />
        )}

        {items.length > 0 && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className={`${T.monoS} text-muted`}>
                Showing {items.length.toLocaleString("en-AU")}
                {!reference && counts[status] !== undefined && ` of ${counts[status]?.toLocaleString("en-AU")}`}
              </p>
              {state.status === "ready" && state.nextCursor && (
                <Button
                  variant="outline"
                  busy={loadingMore}
                  onClick={loadMore}
                  className="min-h-10 border-[1.5px] px-4 py-0 text-[0.9375rem] font-medium pointer-coarse:min-h-11"
                >
                  {loadingMore ? "Loading…" : "Show earlier days"}
                </Button>
              )}
            </div>
            {moreError && <Notice tone="danger">{moreError}</Notice>}
          </div>
        )}
      </section>

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

const NUMBER_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

/** "one", "two" … "nine", then figures ("12"); capitalised at the start of a sentence. */
export function countWords(n: number, start = false): string {
  const word = n < NUMBER_WORDS.length ? NUMBER_WORDS[n] : n.toLocaleString("en-AU");
  return start ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

/**
 * The page's summary sentence ("One failed and two are retrying on their own. Nothing is sending right now."),
 * the count that needs someone underlined in hand-drawn orange. Only counts the API has: the failed and
 * retrying counts from the admin summary, and the sending count from the Sending now list. Nothing until
 * they're in, and nothing while nothing has failed: the Failed chip and its empty list already say so.
 */
export function EmailStory({ failed, retrying, sending }: { failed: number | null; retrying: number | null; sending: number | null }) {
  if (failed === null || retrying === null || failed === 0) return null;
  const failedWords = `${countWords(failed, true)} failed`;
  const retryingWords =
    retrying === 0 ? "nothing is retrying" : `${countWords(retrying)} ${retrying === 1 ? "is" : "are"} retrying on ${retrying === 1 ? "its" : "their"} own`;
  return (
    <p className="max-w-[55rem] text-lg leading-[1.625rem] font-medium tracking-[-0.015em] md:text-[1.375rem] md:leading-[1.875rem]">
      <HandUnderline>{failedWords}</HandUnderline> and {retryingWords}.
      {sending !== null && (
        <span className="text-muted">
          {" "}
          {sending === 0 ? "Nothing is sending right now." : `${countWords(sending, true)} ${sending === 1 ? "is" : "are"} sending right now.`}
        </span>
      )}
    </p>
  );
}

/** A hand-drawn signal-orange stroke under a phrase (the storyline's emphasis). Decorative. */
function HandUnderline({ children }: { children: string }) {
  return (
    <span className="relative whitespace-nowrap">
      {children}
      <svg
        aria-hidden="true"
        viewBox="0 0 200 12"
        preserveAspectRatio="none"
        className="pointer-events-none absolute -bottom-[7px] left-[-2%] h-3 w-[104%] overflow-visible"
      >
        <path d="M2 8 C 30 3, 60 11, 100 6 S 170 3, 198 7" className="stroke-signal" strokeWidth={3} fill="none" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function dayKey(iso: string) {
  return cachedDateTimeFormat("en-CA", { timeZone: PLATFORM_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso),
  );
}

/** "Thu 18 Dec" in Melbourne. */
function dayLabel(iso: string) {
  return cachedDateTimeFormat("en-AU", { timeZone: PLATFORM_TIME_ZONE, weekday: "short", day: "numeric", month: "short" })
    .format(new Date(iso))
    .replace(/,/g, "");
}

/** "09:12" (or with seconds, "09:12:04") on the 24-hour clock, in Melbourne. */
export function clockTime(iso: string, seconds = false) {
  return cachedDateTimeFormat("en-GB", {
    timeZone: PLATFORM_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: "h23",
  }).format(new Date(iso));
}

/**
 * The jobs as a timeline grouped by the Melbourne day they were queued (newest first, as the API lists them):
 * a 2px signal line, a square marker per day ("TODAY Thu 18 Dec"), a smaller orange one per email with its
 * queued time beside it (above it on a phone).
 */
function EmailTimeline({ jobs, render }: { jobs: AdminEmailJob[]; render: (job: AdminEmailJob) => ReactNode }) {
  const [now] = useState(() => Date.now());
  const days: { key: string; label: string; jobs: AdminEmailJob[] }[] = [];
  for (const job of jobs) {
    const key = dayKey(job.createdAt);
    const last = days[days.length - 1];
    if (last && last.key === key) last.jobs.push(job);
    else days.push({ key, label: dayLabel(job.createdAt), jobs: [job] });
  }
  // "Today" and "Yesterday" go by when the list was first drawn.
  const today = dayKey(new Date(now).toISOString());
  const [y, m, d] = today.split("-").map(Number);
  // The calendar day before (not 24 hours before, which a daylight-saving change can push two days back).
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  return (
    <div className="relative before:absolute before:top-3.5 before:bottom-6 before:left-[5px] before:w-0.5 before:bg-signal md:before:left-[65px]">
      {days.map((day) => (
        <div key={day.key}>
          <h3
            className={`relative flex h-7 items-center gap-3 pl-7 font-mono text-xs leading-4 font-medium tracking-[0.06em] uppercase before:absolute before:top-[7px] before:left-0 before:size-3.5 before:rounded-[3px] before:bg-foreground md:pl-24 md:before:left-[59px]`}
          >
            {day.key === today ? "Today" : day.key === yesterday ? "Yesterday" : null}
            <span className="font-normal tracking-normal text-muted normal-case">{day.label}</span>
          </h3>
          <ul className="flex flex-col gap-4 pt-3 pb-5 pl-7 md:pl-24">
            {day.jobs.map((job) => (
              <li key={job.jobId} className="relative">
                <span
                  aria-hidden="true"
                  className="absolute top-1 -left-[27px] size-3 rounded-[3px] bg-signal shadow-[0_0_0_4px_var(--background)] md:top-6 md:-left-[37px]"
                />
                <time
                  dateTime={job.createdAt}
                  className="mb-1.5 block font-mono text-sm leading-[1.125rem] md:absolute md:top-[22px] md:-left-24 md:mb-0 md:w-12 md:text-right"
                >
                  {clockTime(job.createdAt)}
                </time>
                {render(job)}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function jobHeadingId(job: AdminEmailJob) {
  return `email-${job.jobId}`;
}

/** The status tag on an email's card ("Sent", "Sent on try 3", "Failed", "Retrying", "Sending"). */
function JobTag({ job }: { job: AdminEmailJob }) {
  const sent = job.status === "sent";
  const label = sent
    ? job.attempts > 1
      ? `Sent on try ${job.attempts}`
      : "Sent"
    : job.status === "failed"
      ? "Failed"
      : job.status === "pending"
        ? "Retrying"
        : "Sending";
  return (
    <span
      {...(sent ? { "data-tag": "pop-up" } : {})}
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-1.5 font-sans ${T.tag} whitespace-nowrap ${
        sent ? "" : job.status === "failed" ? "bg-danger text-danger-foreground" : "bg-hover text-foreground"
      }`}
    >
      {sent && <CheckIcon className="size-3.5" />}
      {label}
    </span>
  );
}

const emailButtonClass =
  "min-h-10 gap-2 border-[1.5px] px-4 py-0 text-[0.9375rem] leading-[1.3] font-medium tracking-[-0.0075em] whitespace-nowrap pointer-coarse:min-h-11 max-md:flex-1";

function EmailJobItem({
  job,
  getToken,
  onResent,
  onEmailChanged,
}: {
  job: AdminEmailJob;
  getToken: () => Promise<string>;
  onResent: (job: AdminEmailJob) => void;
  /** With the job id the change was submitted for (the answer's job may be a new one, if the old was purged). */
  onEmailChanged: (outcome: AdminOrderEmailChangeResult, submittedId: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const changeButtonRef = useRef<HTMLButtonElement>(null);
  // Cancelled: focus goes back to Change email once it's rendered again.
  const refocusChange = useRef(false);
  const headingId = jobHeadingId(job);

  useEffect(() => {
    if (!refocusChange.current || changing) return;
    refocusChange.current = false;
    changeButtonRef.current?.focus();
  });

  async function resend() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      onResent(await adminResendEmailJob(job.jobId, getToken));
    } catch (err) {
      setError(errorText(err, "Couldn’t resend that. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const sameDay = (iso: string) => dayKey(iso) === dayKey(job.createdAt);
  const canChange = job.orderStatus === "paid" && job.cardOrder !== false;

  return (
    <article
      aria-labelledby={headingId}
      className="grid grid-cols-1 items-center gap-x-6 gap-y-1.5 rounded-xl border border-surface-border bg-background p-4 md:grid-cols-[minmax(0,1fr)_auto] md:px-6 md:py-5"
    >
      <p className={`flex flex-wrap items-center gap-2 font-mono text-xs leading-4 text-muted md:col-start-1`}>
        Order {job.orderReference}
        <JobTag job={job} />
      </p>
      {/* Under its day's heading (h3). The reference is said first, as the card shows it above. */}
      <h4 id={headingId} tabIndex={-1} className="text-lg leading-[1.4375rem] font-bold tracking-[-0.0075em] break-words outline-offset-2 md:col-start-1">
        <span className="sr-only">{`Order ${job.orderReference}:`}</span> {job.eventTitle}
      </h4>
      <dl className="flex flex-wrap gap-x-[18px] gap-y-1 font-mono text-[0.8125rem] leading-[1.125rem] text-muted md:col-start-1 [&_dd]:text-foreground [&>div]:flex [&>div]:gap-[0.6em]">
        <div>
          <dt>To</dt>
          <dd className="break-all">{job.maskedEmail ?? "No address on the order"}</dd>
        </div>
        <div>
          <dt>Attempts</dt>
          <dd>{job.attempts}</dd>
        </div>
        <div>
          <dt>Queued</dt>
          <dd>{clockTime(job.createdAt, true)}</dd>
        </div>
        {job.nextAttemptAt && (
          <div>
            <dt>Next try</dt>
            <dd>{sameDay(job.nextAttemptAt) ? clockTime(job.nextAttemptAt, true) : formatMessageTime(job.nextAttemptAt)}</dd>
          </div>
        )}
        {job.sentAt && (
          <div>
            <dt>Sent</dt>
            <dd>{sameDay(job.sentAt) ? clockTime(job.sentAt, true) : formatMessageTime(job.sentAt)}</dd>
          </div>
        )}
        {job.lastError && (
          <div className="basis-full">
            <dt>Last error</dt>
            <dd className="break-words">{job.lastError}</dd>
          </div>
        )}
        {job.orderStatus !== "paid" && (
          <div className="basis-full">
            <dt>Order</dt>
            <dd>Not paid ({job.orderStatus.replace(/_/g, " ")}): resending won&rsquo;t send anything.</dd>
          </div>
        )}
      </dl>
      {!changing && (job.status !== "sending" || canChange) && (
        <div className="mt-2 flex flex-wrap gap-2 min-[360px]:flex-nowrap md:col-start-2 md:row-span-3 md:row-start-1 md:mt-0">
          {/* Only a paid card order's email can change (the API refuses a free or refunded one). Not while a
              resend is out: its answer, arriving after the change's, would put the job back as it was. */}
          {canChange && (
            <Button
              ref={changeButtonRef}
              variant="outline"
              className={emailButtonClass}
              aria-describedby={headingId}
              disabled={busy}
              onClick={() => setChanging(true)}
            >
              Change email
            </Button>
          )}
          {job.status !== "sending" && (
            <Button variant="outline" className={emailButtonClass} busy={busy} aria-describedby={headingId} onClick={resend}>
              <SendIcon className="size-4" />
              {busy ? "Resending…" : job.status === "sent" ? "Send again" : "Resend now"}
            </Button>
          )}
        </div>
      )}
      {error && (
        <div className="md:col-span-2">
          <Notice tone="danger" role="alert">
            {error}
          </Notice>
        </div>
      )}
      {job.emailChanges && job.emailChanges.length > 0 && (
        <div className="mt-2 md:col-span-2">
          <EmailChangeHistory changes={job.emailChanges} />
        </div>
      )}
      {changing && (
        <div className="md:col-span-2">
          <ChangeEmailForm
            job={job}
            getToken={getToken}
            onDone={(outcome) => {
              setChanging(false);
              if (outcome) onEmailChanged(outcome, job.jobId);
              else refocusChange.current = true;
            }}
          />
        </div>
      )}
    </article>
  );
}

/** The order's email changes, newest first (both addresses masked; an admin's with their reason). */
function EmailChangeHistory({ changes }: { changes: AdminOrderEmailChange[] }) {
  return (
    <div className="flex flex-col gap-1">
      <h5 className="text-sm font-semibold">Email changes</h5>
      <ul className="flex flex-col gap-2 text-sm">
        {changes.map((change, index) => (
          <li key={`${change.changedAt}-${index}`} className="border-l-2 border-surface-border pl-3">
            <p>
              {change.oldMaskedEmail ?? "No address"} &rarr; {change.newMaskedEmail}
            </p>
            <p className="text-muted">
              {change.changedBy === "admin" ? "By support" : "By the buyer"}, {formatMessageTime(change.changedAt)}
            </p>
            {change.reason && <p className="break-words">Reason: {change.reason}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Support moves the order to another address and the tickets are sent there
 * now: any time, any address (checked for mail, not against the typo list:
 * support has confirmed it with the buyer), with a reason that's logged.
 * `onDone({result, job})` once the API has answered (`unchanged` for the
 * same address: nothing was done); `onDone(null)` on Cancel.
 */
function ChangeEmailForm({
  job,
  getToken,
  onDone,
}: {
  job: AdminEmailJob;
  getToken: () => Promise<string>;
  onDone: (outcome: AdminOrderEmailChangeResult | null) => void;
}) {
  const id = useId();
  const emailId = `${id}-email`;
  const reasonId = `${id}-reason`;
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  // What the fields hold now, for an answer that arrives after they've been edited.
  const latest = useRef({ email: "", reason: "" });

  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    const emailProblem = buyerEmailError(email) ? "Enter the new email address." : null;
    const trimmed = reason.trim();
    const reasonProblem =
      Array.from(trimmed).length < REASON_MIN
        ? "Say why, in a few words."
        : Array.from(trimmed).length > REASON_MAX
          ? `Use ${REASON_MAX} characters or fewer.`
          : null;
    setEmailError(emailProblem);
    setReasonError(reasonProblem);
    if (emailProblem) {
      emailRef.current?.focus();
      return;
    }
    if (reasonProblem) {
      reasonRef.current?.focus();
      return;
    }
    const sentEmail = email.trim();
    setBusy(true);
    try {
      onDone(await adminChangeOrderEmail(job.jobId, { email: sentEmail, reason: trimmed }, getToken));
    } catch (err) {
      setBusy(false);
      if (err instanceof ApiError && err.fieldErrors && (err.fieldErrors.email || err.fieldErrors.reason)) {
        // Each about the value sent: not put on a field that's been corrected since.
        const emailProblem = latest.current.email.trim() === sentEmail ? (err.fieldErrors.email ?? null) : null;
        const reasonProblem = latest.current.reason.trim() === trimmed ? (err.fieldErrors.reason ?? null) : null;
        setEmailError(emailProblem);
        setReasonError(reasonProblem);
        if (emailProblem) emailRef.current?.focus();
        else if (reasonProblem) reasonRef.current?.focus();
        return;
      }
      setFormError(errorText(err, "Couldn’t change the email. Try again."));
    }
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={`Change email for order ${job.orderReference}`}
      // A hairline sets the form apart from the order's details and history above it.
      className="mt-2 flex max-w-md flex-col gap-4 border-t border-surface-border pt-4"
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={emailId} className={T.bodySStrong}>
          New email
        </label>
        <input
          ref={emailRef}
          id={emailId}
          type="email"
          inputMode="email"
          required
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          value={email}
          onChange={(e) => {
            latest.current.email = e.target.value;
            setEmail(e.target.value);
            setEmailError(null);
          }}
          aria-invalid={emailError ? true : undefined}
          aria-describedby={emailError ? `${emailId}-error` : undefined}
          className={adminInputClass}
        />
        {emailError && (
          <p id={`${emailId}-error`} role="alert" className="text-sm text-danger error-icon">
            {emailError}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={reasonId} className={T.bodySStrong}>
          Reason
        </label>
        <textarea
          ref={reasonRef}
          id={reasonId}
          rows={3}
          // No maxLength: it counts UTF-16 units, so an emoji would stop typing short of REASON_MAX characters;
          // the length is checked on Change and send, in characters as the API counts them.
          required
          value={reason}
          onChange={(e) => {
            latest.current.reason = e.target.value;
            setReason(e.target.value);
            setReasonError(null);
          }}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? `${reasonId}-hint ${reasonId}-error` : `${reasonId}-hint`}
          className={adminInputClass}
        />
        <p id={`${reasonId}-hint`} className="text-sm text-muted">
          What the buyer confirmed. Leave email addresses out.
        </p>
        {reasonError && (
          <p id={`${reasonId}-error`} role="alert" className="text-sm text-danger error-icon">
            {reasonError}
          </p>
        )}
      </div>
      {formError && (
        <Notice tone="danger" role="alert">
          {formError}
        </Notice>
      )}
      <p className="text-sm text-muted">The tickets are sent to the new address straight away. QR codes don&rsquo;t change.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="signal" className={emailButtonClass} busy={busy}>
          {busy ? "Changing…" : "Change and send"}
        </Button>
        {/* Not while it's being sent: the change may still go through, and its answer belongs in this form. */}
        <Button variant="outline" className={emailButtonClass} disabled={busy} onClick={() => onDone(null)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
