"use client";

import { useEffect, useState, type ReactNode } from "react";
import { saveBlob } from "@/components/analytics/ExportCsvButton";
import { DashButton } from "@/components/dashboard/ui/DashButton";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import { ApiError } from "@/lib/api/client";
import { downloadPayoutStatement, getMyPayouts } from "@/lib/api/organisers";
import type { OrganiserPayoutEvent, OrganiserPayouts } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { formatEventDateShort } from "@/lib/format";
import { DELAYED_PAYOUTS_COPY, PARTIAL_REFUNDS_COPY } from "@/lib/payouts-copy";

const PAGE_SIZE = 20;

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; payouts: OrganiserPayouts };

function errorText(err: unknown, fallback: string) {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 ? err.message : fallback;
}

const WHOLE = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 0 });
const WITH_CENTS = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** "A$6,234", "A$45.50": the frame's amounts, grouped, with cents only when there are some. */
export function payoutAmount(cents: number): string {
  return `A$${(cents % 100 === 0 ? WHOLE : WITH_CENTS).format(cents / 100)}`;
}

/** A row's state in the frame's words: Scheduled (due later), Processing (due, not sent yet), Paid. */
type RowState = { label: "Scheduled" | "Processing" | "Paid"; tone: "lilac" | "yellow" | "green" };

function rowState(item: OrganiserPayoutEvent, now: number): RowState {
  if (item.pendingCents > 0) {
    return item.dueAt && new Date(item.dueAt).getTime() > now
      ? { label: "Scheduled", tone: "lilac" }
      : { label: "Processing", tone: "yellow" };
  }
  return { label: "Paid", tone: "green" };
}

/** Only when an event's share is partly paid and partly not: "A$10 paid · A$45.50 scheduled". */
function partsLine(item: OrganiserPayoutEvent, state: RowState): string | null {
  const paid = item.paidOutCents + item.sentCents;
  if (paid === 0 || item.pendingCents === 0) return null;
  return `${payoutAmount(paid)} paid · ${payoutAmount(item.pendingCents)} ${state.label.toLowerCase()}`;
}

/** The soonest due date among the loaded pending shares, and the events they're from. */
function nextPayout(items: OrganiserPayoutEvent[]): { dueAt?: string; titles: string[] } {
  const pending = items.filter((item) => item.pendingCents > 0);
  const dueAt = pending
    .map((item) => item.dueAt)
    .filter((due): due is string => Boolean(due))
    .sort()[0];
  return { dueAt, titles: [...new Set(pending.map((item) => item.title || "Untitled event"))] };
}

function joinTitles(titles: string[]): string {
  if (titles.length <= 1) return titles.join("");
  return `${titles.slice(0, -1).join(", ")} and ${titles[titles.length - 1]}`;
}

/** A row's date: when its share goes out (pending), when it was sent, else when the event ended. */
function rowDate(item: OrganiserPayoutEvent): string {
  if (item.pendingCents > 0 && item.dueAt) return formatEventDateShort(item.dueAt);
  if (item.paidAt) return formatEventDateShort(item.paidAt);
  return `Ended ${formatEventDateShort(item.endsAt)}`;
}

/**
 * The organiser's money on /dashboard/payouts, laid out as Latte's FINAL Payouts frame (807:11867): the orange
 * "Next payout" card (what's pending, when it goes out and from which events, holding the bank row the page passes
 * in), this year's three tinted rows (paid out, booking fees absorbed, refunds), "History" with "Statements ↓" (one
 * row per event, newest first, with its state pill and its gross and refunds), the timing note, then Download
 * statements (this year's CSV, and earlier years'). Amounts are the organiser's share. The timing is what happens
 * (lib/payouts-copy.ts), not the frame's "every Friday"; refunds are those in full (a part refund isn't taken off).
 */
export default function PayoutsEarnings({ account, payoutsEnabled }: { account?: ReactNode; payoutsEnabled: boolean }) {
  const auth = useAuth();
  const getToken = auth.getAccessToken;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; state: LoadState } | null>(null);
  const state: LoadState = result?.attempt === attempt ? result.state : { status: "loading" };
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const [statement, setStatement] = useState<{ year: number | null; error: string | null }>({ year: null, error: null });

  /** Download statements: the year's CSV (GET /organisers/me/payouts/statement.csv), saved as a file. */
  async function downloadStatement(year: number) {
    if (statement.year !== null) return;
    setStatement({ year, error: null });
    try {
      saveBlob(await downloadPayoutStatement(year, getToken), `sheltuh-payouts-${year}.csv`);
      setStatement({ year: null, error: null });
    } catch (err) {
      setStatement({ year: null, error: errorText(err, "Couldn’t download the statement. Try again.") });
    }
  }

  useEffect(() => {
    let cancelled = false;
    getMyPayouts(getToken, { limit: PAGE_SIZE }).then(
      (payouts) => {
        if (!cancelled) setResult({ attempt, state: { status: "ready", payouts } });
      },
      (err: unknown) => {
        if (!cancelled) {
          setResult({ attempt, state: { status: "error", message: errorText(err, "Couldn’t load your payouts.") } });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [getToken, attempt]);

  async function loadMore() {
    if (state.status !== "ready" || !state.payouts.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await getMyPayouts(getToken, { limit: PAGE_SIZE, cursor: state.payouts.nextCursor });
      setResult((current) => {
        if (!current || current.attempt !== attempt || current.state.status !== "ready") return current;
        const known = new Set(current.state.payouts.items.map((i) => i.eventId));
        return {
          attempt,
          state: {
            status: "ready",
            payouts: {
              ...current.state.payouts,
              items: [...current.state.payouts.items, ...page.items.filter((i) => !known.has(i.eventId))],
              nextCursor: page.nextCursor,
            },
          },
        };
      });
    } catch (err) {
      setMoreError(errorText(err, "Couldn’t load more."));
    } finally {
      setLoadingMore(false);
    }
  }

  const ready = state.status === "ready" ? state.payouts : null;
  const pendingCents = ready?.totals.pendingCents ?? 0;
  const next = ready ? nextPayout(ready.items) : null;
  const nextLine =
    pendingCents > 0 && next
      ? [next.dueAt ? `Goes out ${formatEventDateShort(next.dueAt)}` : null, next.titles.length ? `from ${joinTitles(next.titles)}` : null]
          .filter(Boolean)
          .join(" · ")
      : "Nothing waiting to be paid";
  // The orange card is there once payouts are on (it holds the account row); before that, only if money is waiting.
  const showNext = payoutsEnabled || pendingCents > 0;
  const statementYears = ready?.statementYears ?? [];

  return (
    <div aria-busy={state.status === "loading" ? true : undefined} className="flex flex-col gap-6">
      {showNext && (
        <section aria-labelledby="next-payout-heading" data-next-payout="" className="flex flex-col gap-2 rounded-card bg-signal p-6 text-ink">
          <h2 id="next-payout-heading" className="dash-body-s font-medium">
            Next payout
          </h2>
          {ready && (
            <>
              <p className="dash-h2 tabular-nums">{payoutAmount(pendingCents)}</p>
              {nextLine && <p className="dash-mono-m break-words">{nextLine}</p>}
            </>
          )}
          {account}
        </section>
      )}

      {state.status === "loading" && <LoadingState text="Loading your payouts…" />}

      {state.status === "error" && (
        <div className="flex flex-col items-start gap-3">
          <Notice tone="danger" role="alert">
            {state.message}
          </Notice>
          <DashButton variant="outline" onClick={() => setAttempt((n) => n + 1)} className="pointer-coarse:min-h-11">
            Try again
          </DashButton>
        </div>
      )}

      {ready &&
        (ready.items.length === 0 ? (
          <p className="dash-body-s rounded-card bg-surface p-6 text-muted">No ticket sales yet.</p>
        ) : (
          <>
            <dl data-payout-totals="" className="flex flex-col gap-2">
              {ready.year ? (
                <>
                  <Total label="Paid out this year" cents={ready.year.paidOutCents} tag="pop-up" />
                  <Total label="Booking fees absorbed" cents={ready.year.absorbedFeesCents} tag="live-music" />
                  <Total label="Refunds this year" cents={ready.year.refundedCents} tag="fashion" />
                </>
              ) : (
                <Total label="Paid out so far" cents={ready.totals.paidOutCents + ready.totals.sentCents} tag="pop-up" />
              )}
            </dl>

            <section aria-labelledby="payouts-history-heading" className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-4">
                <h2 id="payouts-history-heading" className="dash-h4">
                  History
                </h2>
                {statementYears.length > 0 && (
                  <a
                    href="#payout-statements"
                    className="dash-body-s inline-flex min-h-11 items-center gap-1 font-medium text-foreground underline underline-offset-4 hover:decoration-2 sm:min-h-0"
                  >
                    Statements<span aria-hidden="true">↓</span>
                  </a>
                )}
              </div>
              <ul className="flex flex-col divide-y divide-surface-border rounded-card border border-surface-border">
                {ready.items.map((item) => {
                  const row = rowState(item, now);
                  const parts = partsLine(item, row);
                  return (
                    <li key={item.eventId} data-payout-row={row.label.toLowerCase()} className="flex flex-col gap-2 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <p className="dash-mono-s text-muted">{rowDate(item)}</p>
                        <StatusPill tone={row.tone}>{row.label}</StatusPill>
                      </div>
                      <div className="dash-body-s flex items-start justify-between gap-4 font-medium">
                        <h3 className="dash-body-s min-w-0 font-medium break-words">{item.title || "Untitled event"}</h3>
                        <p className="shrink-0 tabular-nums">
                          {payoutAmount(item.paidOutCents + item.sentCents + item.pendingCents)}
                        </p>
                      </div>
                      {item.beforeRefundsCents !== undefined && (
                        <p className="dash-body-s text-muted">
                          Gross {payoutAmount(item.beforeRefundsCents)} · Refunds {payoutAmount(item.refundedCents ?? 0)}
                        </p>
                      )}
                      {parts && <p className="dash-body-s text-muted">{parts}</p>}
                    </li>
                  );
                })}
              </ul>
              {ready.nextCursor && (
                <div className="flex flex-col items-start gap-3">
                  {moreError && (
                    <Notice tone="danger" role="alert">
                      {moreError}
                    </Notice>
                  )}
                  <DashButton variant="outline" busy={loadingMore} onClick={loadMore} className="min-h-11">
                    {loadingMore ? "Loading…" : "Load more"}
                  </DashButton>
                </div>
              )}
            </section>
          </>
        ))}

      {ready && ready.items.length > 0 && (
        <p data-payouts-note="" className="dash-body-s text-muted">
          {ready.delayedPayouts ? `${DELAYED_PAYOUTS_COPY} ` : ""}Buyers paid the booking fee unless you chose to absorb it. Refunds
          are tickets refunded in full. {PARTIAL_REFUNDS_COPY}
        </p>
      )}
      {ready && ready.items.length === 0 && ready.delayedPayouts && <p className="dash-body-s text-muted">{DELAYED_PAYOUTS_COPY}</p>}

      {statementYears.length > 0 && (
        <section id="payout-statements" aria-label="Statements" className="flex scroll-mt-24 flex-col gap-3">
          <DashButton
            variant="outline"
            block
            busy={statement.year === statementYears[0]}
            onClick={() => void downloadStatement(statementYears[0])}
            // Block: the frame's 326×55 bar with a body-size label (not the small buttons' 12px tag).
            className="dash-body-m h-13.5 font-medium"
          >
            {statement.year === statementYears[0] ? "Preparing…" : "Download statements"}{" "}
            <span className="sr-only">for {statementYears[0]} (CSV)</span>
          </DashButton>
          {statementYears.length > 1 && (
            <p className="dash-body-s text-muted">
              Earlier years:{" "}
              {statementYears.slice(1).map((year, index) => (
                <span key={year}>
                  {index > 0 && <span aria-hidden="true"> · </span>}
                  <button
                    type="button"
                    aria-busy={statement.year === year || undefined}
                    onClick={() => void downloadStatement(year)}
                    aria-label={`Download the ${year} statement (CSV)`}
                    className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-4 sm:min-h-0"
                  >
                    {year}
                  </button>
                </span>
              ))}
            </p>
          )}
          {statement.error && (
            <p role="alert" className="dash-body-s text-danger">
              {statement.error}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

/** A total as the frame draws its year rows: a tinted bar, radius 16, the label (Body/S) left, the amount (Bold 18) right. */
function Total({ label, cents, tag }: { label: string; cents: number; tag: string }) {
  return (
    <div data-tag={tag} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-card p-4">
      <dt className="dash-body-s">{label}</dt>
      <dd className="text-lg leading-[1.2] font-bold tabular-nums">{payoutAmount(cents)}</dd>
    </div>
  );
}
