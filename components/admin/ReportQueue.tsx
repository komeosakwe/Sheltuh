"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import MessageField from "@/components/messages/MessageField";
import { reportReasonLabel } from "@/components/messages/shared";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { adminGetReport, adminListReports, adminResolveReport } from "@/lib/api/admin";
import { ApiError } from "@/lib/api/client";
import type { AdminReport, ReportStatus, ResolveReportInput } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { useStatusParam } from "./admin-list-url";
import { AdminChip, AdminChips, AdminEmpty, AdminSectionHead, adminCardClass, T } from "./admin-ui";
import { useAdminSummary } from "./AdminSummaryProvider";
import { formatMessageTime } from "@/lib/format";
import { validateMessage } from "@/lib/message-text";
import { LoadingState } from "@/components/ui/ProgressLoader";
import ProfileReportDetails from "./ProfileReportDetails";

const TARGET_LABELS: Record<NonNullable<AdminReport["targetType"]>, string> = {
  conversation: "Messages",
  attendee: "Who’s Going name",
  profile: "Member profile",
  event: "Event",
  event_message: "Event chat message",
  event_photo: "Event photo",
};

/** Each filter's label (what happened to the reports in it) and its list's heading. */
const STATUSES: { value: ReportStatus; label: string; heading: string }[] = [
  { value: "open", label: "Open", heading: "Open reports" },
  { value: "actioned", label: "Action taken", heading: "Reports: action taken" },
  { value: "dismissed", label: "Dismissed", heading: "Dismissed reports" },
];

type ResolveAction = ResolveReportInput["action"];

/** What's announced once a report is resolved. */
const RESOLVED: Record<ResolveAction, string> = {
  dismiss: "Report dismissed.",
  suspend: "Member suspended. Report closed.",
  action: "Report closed as dealt with.",
};

const REPORT_CHANGED = "Something was added to this report.";

type LoadState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; items: AdminReport[]; nextCursor?: string };

function errorText(err: unknown, fallback: string) {
  return err instanceof ApiError && err.status >= 400 && err.status < 500 ? err.message : fallback;
}

/**
 * /admin/reports: members' reports. Open ones oldest first, with Dismiss or
 * Suspend, or for an event Dismiss or Dealt with (with an optional private note); resolved ones for reference. Each
 * says what was reported (messages, a Who's Going name, a member profile, an event);
 * a profile report shows the copies taken (photo, bio, Instagram) and can
 * remove any of them from the profile, with a reason. Everything a report
 * carries is plain text, shown as text. The filter is kept in `?status=`.
 */
export default function ReportQueue() {
  const auth = useAuth();
  const adminSummary = useAdminSummary();
  const getToken = auth.getAccessToken;
  const [status, setStatus] = useStatusParam("/admin/reports", STATUSES, "open");
  const [attempt, setAttempt] = useState(0);
  const key = `${status}#${attempt}`;
  const [result, setResult] = useState<{ key: string; state: LoadState } | null>(null);
  const state: LoadState = result?.key === key ? result.state : { status: "loading" };
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const pendingFocus = useRef<string | "heading" | null>(null);

  useEffect(() => {
    let cancelled = false;
    adminListReports(status, getToken).then(
      (page) => {
        if (!cancelled) setResult({ key, state: { status: "ready", items: page.items, nextCursor: page.nextCursor } });
      },
      (err: unknown) => {
        if (!cancelled) setResult({ key, state: { status: "error", message: errorText(err, "Couldn’t load reports.") } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [status, getToken, key]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    const element = target === "heading" ? headingRef.current : document.getElementById(`report-${target}`);
    if (!element) return; // Not rendered yet: an earlier render's effects can run first.
    pendingFocus.current = null;
    element.focus();
  });

  function setItems(change: (items: AdminReport[]) => AdminReport[], nextCursor?: string | null) {
    setResult((current) =>
      current && current.key === key && current.state.status === "ready"
        ? {
            key,
            state: {
              status: "ready",
              items: change(current.state.items),
              nextCursor: nextCursor === undefined ? current.state.nextCursor : (nextCursor ?? undefined),
            },
          }
        : current,
    );
  }

  /** A report left the open queue (resolved here, or by someone else): focus the next one. */
  function removed(report: AdminReport, items: AdminReport[], message: string) {
    adminSummary?.refresh(); // The hub's and sub-nav's open count.
    const index = items.findIndex((r) => r.reportId === report.reportId);
    const next = items[index + 1] ?? items[index - 1];
    setItems((current) => current.filter((r) => r.reportId !== report.reportId));
    setAnnouncement(message);
    pendingFocus.current = next ? next.reportId : "heading";
  }

  /** Something was added to a report since it was loaded: show it as it is now, from its heading. */
  function changed(report: AdminReport) {
    setItems((current) => current.map((r) => (r.reportId === report.reportId ? report : r)));
    setAnnouncement(`${REPORT_CHANGED} It’s still open.`);
    pendingFocus.current = report.reportId;
  }

  async function loadMore() {
    if (state.status !== "ready" || !state.nextCursor || loadingMore) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await adminListReports(status, getToken, state.nextCursor);
      const known = new Set(state.items.map((r) => r.reportId));
      const fresh = page.items.filter((r) => !known.has(r.reportId));
      setItems((current) => [...current, ...fresh], page.nextCursor ?? null);
      if (fresh[0]) pendingFocus.current = fresh[0].reportId;
    } catch (err) {
      setMoreError(errorText(err, "Couldn’t load more reports."));
    } finally {
      setLoadingMore(false);
    }
  }

  const current = STATUSES.find((s) => s.value === status)?.heading ?? status;

  return (
    <div className="flex flex-col gap-8 md:gap-10">
      <AdminChips label="Show reports">
        {STATUSES.map((s) => (
          <AdminChip
            key={s.value}
            pressed={status === s.value}
            count={s.value === "open" ? (adminSummary?.summary?.reportsOpen.count ?? null) : null}
            onClick={() => {
              setStatus(s.value);
              setAnnouncement("");
            }}
          >
            {s.label}
          </AdminChip>
        ))}
      </AdminChips>

      <section
        aria-labelledby="reports-heading"
        aria-busy={state.status === "loading" ? true : undefined}
        className="flex flex-col gap-4"
      >
        <AdminSectionHead
          id="reports-heading"
          headingRef={headingRef}
          title={current}
          count={state.status === "ready" ? state.items.length : null}
          more={state.status === "ready" && Boolean(state.nextCursor)}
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

        {state.status === "ready" && state.items.length === 0 && (
          <AdminEmpty title={status === "open" ? "Nothing to review" : "None yet"}>
            {status === "open" ? "Reports about members and events show up here, oldest first." : null}
          </AdminEmpty>
        )}

        {state.status === "ready" && state.items.length > 0 && (
          <ul className="flex flex-col gap-4">
            {state.items.map((report, _i, items) => (
              <ReportItem
                key={report.reportId}
                report={report}
                getToken={getToken}
                onResolved={(resolved, action) =>
                  removed(resolved, items, RESOLVED[action])
                }
                onChanged={changed}
                onGone={(gone) => removed(gone, items, "That report was already resolved by someone else.")}
              />
            ))}
          </ul>
        )}

        {state.status === "ready" && state.nextCursor && (
          <div className="mt-2 flex flex-col items-start gap-3">
            {moreError && <Notice tone="danger">{moreError}</Notice>}
            <Button variant="outline" busy={loadingMore} onClick={loadMore} className="min-h-11">
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </section>

      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}

function ReportItem({
  report,
  getToken,
  onResolved,
  onGone,
  onChanged,
}: {
  report: AdminReport;
  getToken: () => Promise<string>;
  onResolved: (report: AdminReport, action: ResolveAction) => void;
  onGone: (report: AdminReport) => void;
  onChanged: (report: AdminReport) => void;
}) {
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [busy, setBusy] = useState<ResolveAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  const isEvent = report.targetType === "event";
  const isChat = report.targetType === "event_message";
  const name = isEvent ? (report.eventTitle ?? "Unknown event") : (report.reportedDisplayName ?? "Unknown member");
  const open = report.status === "open";
  const noteId = `note-${report.reportId}`;
  const canSuspend = !isEvent && report.reportedAccountExists && !report.reportedSuspended;
  // Opening the suspend confirm focuses its safe choice (Cancel); Cancel returns to "Suspend member".
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingFocus.current) return;
    const element = document.getElementById(pendingFocus.current);
    if (!element) return; // Not rendered yet: the mount's effect can run after the click.
    pendingFocus.current = null;
    element.focus();
  }, [confirmSuspend]);

  /** Not closed: something was added that wasn't on screen. Loads the report again; a decision is made afresh. */
  async function reload() {
    setConfirmSuspend(false);
    try {
      const fresh = await adminGetReport(report.reportId, getToken);
      if (fresh.status !== "open") {
        onGone(report);
        return;
      }
      setAdded(true);
      onChanged(fresh);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        onGone(report);
        return;
      }
      setError(`${REPORT_CHANGED} It couldn’t be loaded, so the report is still open. Reload the page to read it.`);
    }
    setBusy(null);
  }

  async function resolve(action: ResolveAction) {
    if (busy) return;
    setError(null);
    setAdded(false);
    const invalid = validateMessage(note, { label: "Notes", optional: true });
    setNoteError(invalid);
    if (invalid) {
      document.getElementById(noteId)?.focus();
      return;
    }
    setBusy(action);
    try {
      await adminResolveReport(
        report.reportId,
        { action, note: note.trim() || undefined, additionsSeen: report.additions?.length ?? 0 },
        getToken,
      );
      onResolved(report, action);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (err.body?.code === "report_changed") return reload();
        onGone(report);
        return;
      }
      if (err instanceof ApiError && err.fieldErrors?.note) {
        setNoteError(err.fieldErrors.note);
        document.getElementById(noteId)?.focus();
      } else {
        setError(errorText(err, "Couldn’t save that. Try again."));
      }
      setBusy(null);
    }
  }

  return (
    <li className={`${adminCardClass} p-4 md:p-6`}>
      <article aria-labelledby={`report-${report.reportId}`} className="flex flex-col gap-4">
        <header className="flex flex-col gap-1">
          {report.targetType && <p className="eyebrow text-muted">{TARGET_LABELS[report.targetType]}</p>}
          <h3
            id={`report-${report.reportId}`}
            tabIndex={-1}
            className={`break-words outline-offset-2 ${T.h4}`}
          >
            {reportReasonLabel(report.reason)}: {name}
          </h3>
          <p className={`${T.monoS} text-muted`}>
            Reported {formatMessageTime(report.createdAt)}
            {!isEvent && report.eventTitle && (
              <>
                {" "}
                · {isChat ? "In the chat for" : "Met at"} {report.eventTitle}
              </>
            )}
            {isEvent && !report.eventId && <> · Event deleted</>}
            {!isEvent && !report.reportedAccountExists && <> · Account deleted</>}
            {report.reportedSuspended && <> · Currently suspended</>}
          </p>
        </header>

        {isEvent && report.eventId && (
          <p className="text-sm">
            <Link href={`/admin/events/${encodeURIComponent(report.eventId)}/edit`} className="font-semibold underline">
              Open the event
            </Link>
          </p>
        )}

        {report.targetType === "profile" && <ProfileReportDetails report={report} getToken={getToken} />}

        {report.details && (
          <div>
            <p className="eyebrow text-muted">Reporter&rsquo;s details</p>
            <p className="mt-1 text-sm break-words whitespace-pre-wrap">{report.details}</p>
          </div>
        )}

        {report.additions?.map((added, index) => (
          <div key={index}>
            <p className="eyebrow text-muted">Reported again {formatMessageTime(added.createdAt)}</p>
            <p className="mt-1 text-sm font-semibold">{reportReasonLabel(added.reason)}</p>
            {added.details && <p className="mt-1 text-sm break-words whitespace-pre-wrap">{added.details}</p>}
          </div>
        ))}

        {report.messageBody && (
          <div>
            <p className="eyebrow text-muted">Reported message</p>
            <p className="mt-1 bg-surface px-3 py-2 text-sm break-words whitespace-pre-wrap">{report.messageBody}</p>
          </div>
        )}

        {report.context.length > 0 && (
          <details className="group text-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold [&::-webkit-details-marker]:hidden">
              <span aria-hidden="true" className="inline-block motion-safe:transition-transform group-open:rotate-90">
                ▸
              </span>
              {isChat ? "Chat around the message" : "Conversation before the report"} ({report.context.length})
            </summary>
            <ol className="mt-2 flex flex-col gap-2">
              {report.context.map((line, index) => (
                <li key={index} className="flex flex-col gap-0.5">
                  <span className="text-xs text-muted">
                    {line.name ?? (line.from === "reported" ? name : "Reporter")}
                    {line.from === "reporter" && line.name ? " (reporter)" : ""} · {formatMessageTime(line.sentAt)}
                  </span>
                  <span className="break-words whitespace-pre-wrap">{line.body}</span>
                </li>
              ))}
            </ol>
          </details>
        )}

        {!open && (
          <p className="text-xs text-muted">
            {report.status === "actioned" ? (isEvent ? "Dealt with" : "Suspended") : "Dismissed"}
            {report.resolvedAt && <> {formatMessageTime(report.resolvedAt)}</>}
            {report.resolutionNote && (
              <>
                {" "}
                · Note: <span className="break-words whitespace-pre-wrap text-foreground">{report.resolutionNote}</span>
              </>
            )}
          </p>
        )}

        {open && (
          <div className="flex flex-col gap-3 border-t border-surface-border pt-4">
            <MessageField
              id={noteId}
              label="Note (admins only, optional)"
              value={note}
              onChange={setNote}
              error={noteError}
              rows={2}
            />
            {/* Said by the queue's status message, with focus on the report's heading. */}
            {added && (
              <Notice>
                <strong>{REPORT_CHANGED}</strong> It&rsquo;s under &ldquo;Reported again&rdquo; above. The report is still open:
                read it, then choose.
              </Notice>
            )}
            {error && (
              <Notice tone="danger" role="alert">
                {error}
              </Notice>
            )}
            {confirmSuspend ? (
              <div role="group" aria-labelledby={`suspend-${report.reportId}`} className="flex flex-col gap-3">
                <p id={`suspend-${report.reportId}`} className="text-sm font-semibold">
                  Suspend {name}? They&rsquo;ll be hidden from Who&rsquo;s Going, and can&rsquo;t send messages or
                  change their profile.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="danger" size="sm" className="min-h-11" busy={busy !== null} onClick={() => resolve("suspend")}>
                    {busy === "suspend" ? "Suspending…" : "Yes, suspend"}
                  </Button>
                  <Button
                    id={`suspend-cancel-${report.reportId}`}
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    busy={busy !== null}
                    onClick={() => {
                      pendingFocus.current = `suspend-open-${report.reportId}`;
                      setConfirmSuspend(false);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" className="min-h-11" busy={busy !== null} onClick={() => resolve("dismiss")}>
                  {busy === "dismiss" ? "Dismissing…" : "Dismiss"}
                </Button>
                {isEvent && (
                  <Button size="sm" className="min-h-11" busy={busy !== null} onClick={() => resolve("action")}>
                    {busy === "action" ? "Closing…" : "Dealt with"}
                  </Button>
                )}
                {/* Nothing to suspend: the account is gone, or it's suspended already. */}
                {canSuspend && (
                  <Button
                    id={`suspend-open-${report.reportId}`}
                    variant="danger"
                    size="sm"
                    className="min-h-11"
                    busy={busy !== null}
                    onClick={() => {
                      setError(null);
                      pendingFocus.current = `suspend-cancel-${report.reportId}`;
                      setConfirmSuspend(true);
                    }}
                  >
                    Suspend member
                  </Button>
                )}
              </div>
            )}
            {!isEvent && !canSuspend && (
              <p className="text-xs text-muted">
                {!report.reportedAccountExists
                  ? "Suspending isn’t available: they’ve deleted their account."
                  : "They’re already suspended, so there’s nothing more to do than dismiss this."}
              </p>
            )}
          </div>
        )}
      </article>
    </li>
  );
}
