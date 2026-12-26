"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { adminGetTicketHolds, adminReleaseTicketHolds } from "@/lib/api/admin";
import type { GetToken } from "@/lib/api/client";
import type { TicketHoldsState } from "@/lib/api/types";
import { formatDayTime } from "@/lib/format";
import { T, adminButtonClass, adminInputClass } from "./admin-ui";
import { actionErrorText } from "./OrganiserItem";

/** The API's limit for the reason (lib/server/handlers/admin.ts, MAX_RELEASE_HOLDS_REASON_LENGTH). */
const MAX_REASON_LENGTH = 500;

/** How long new checkouts hold nothing. */
const STOP_CHOICES = [
  { minutes: 30, label: "30 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 180, label: "3 hours" },
  { minutes: 1440, label: "24 hours" },
] as const;

const tickets = (n: number) => `${n} ${n === 1 ? "ticket" : "tickets"}`;
const checkouts = (n: number) => `${n} ${n === 1 ? "checkout" : "checkouts"}`;
const heldNow = (state: TicketHoldsState) =>
  state.people === 0 ? "No tickets are held in checkouts right now." : `${tickets(state.people)} held in ${checkouts(state.orders)} right now.`;

/**
 * Ticket holds… in a published event's Details (docs/architecture.md, "General
 * admission holds"): what's held now, and a way to stop holding tickets for a
 * while, with or without releasing the ones held now, or to start again. Says
 * what each does to people paying right now, and asks why (kept in the
 * event's log). Nothing here cancels or refunds anything.
 */
export default function ReleaseTicketHolds({ eventId, title, getToken }: { eventId: string; title: string; getToken: GetToken }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<TicketHoldsState | null>(null);
  const [release, setRelease] = useState(true);
  const [minutes, setMinutes] = useState(60);
  const [reason, setReason] = useState("");
  const [reasonMissing, setReasonMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = `ticket-holds-${eventId}`;

  async function toggle() {
    const opening = !open;
    setOpen(opening);
    setDone(null);
    setError(null);
    setReasonMissing(false);
    if (!opening) return;
    setState(null);
    try {
      setState(await adminGetTicketHolds(eventId, getToken));
    } catch (err) {
      setError(actionErrorText(err, "Couldn’t check what’s held. You can still make a change."));
    }
  }

  async function send(input: { release: boolean; stopMinutes: number }) {
    if (busy) return;
    if (!reason.trim()) {
      setReasonMissing(true);
      document.getElementById(`${id}-reason`)?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await adminReleaseTicketHolds(eventId, { reason: reason.trim(), ...input }, getToken);
      setDone(
        [
          result.stoppedUntil
            ? `New checkouts won’t hold tickets until ${formatDayTime(result.stoppedUntil)}.`
            : "New checkouts hold tickets again.",
          input.release &&
            (result.people === 0
              ? "Nothing was held, so nothing was released."
              : `Released ${tickets(result.people)} held in ${checkouts(result.orders)}. Those checkouts can still pay if the tickets are there.`),
        ]
          .filter(Boolean)
          .join(" "),
      );
      setReason("");
      setOpen(false);
      document.getElementById(id)?.focus();
    } catch (err) {
      setError(actionErrorText(err, "Couldn’t change the ticket holds. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const choices = [
    {
      value: true,
      label: "Stop holding, and release what’s held now",
      hint: "People paying right now lose their held tickets too: they get them only if they pay before someone else does, and are refunded in full if not.",
    },
    {
      value: false,
      label: "Only stop holding",
      hint: "People paying right now keep their tickets. What they don’t buy comes back within about 20 minutes.",
    },
  ];

  return (
    <div className="flex flex-col gap-3 border-t border-surface-border pt-2" data-release-holds="">
      <div className="flex flex-wrap items-center gap-x-3">
        <span className={`${T.monoS} text-muted`}>Ticket holds</span>
        <Button id={id} className={adminButtonClass("outline")} aria-label={`Ticket holds: ${title}…`} aria-expanded={open} onClick={toggle}>
          Ticket holds…
        </Button>
      </div>
      {open && (
        <div role="group" aria-label={`Ticket holds for ${title}`} className="flex flex-col gap-4">
          <p role="status" className={T.bodyS}>
            {state && heldNow(state)}
            {state?.stoppedUntil && ` New checkouts aren’t holding tickets until ${formatDayTime(state.stoppedUntil)}.`}
          </p>
          <p className={T.bodyS}>
            Tickets are held while a buyer pays. If they’re being held by checkouts that don’t look real, stop holding for a while: every new
            checkout then goes to whoever pays first. Nothing is cancelled.
          </p>
          <fieldset className="flex flex-col gap-2">
            <legend className={`mb-2 ${T.bodySStrong}`}>What to do</legend>
            {choices.map((choice) => (
              <label key={String(choice.value)} className="flex min-h-11 items-start gap-3 py-1">
                <input
                  type="radio"
                  name={`${id}-release`}
                  checked={release === choice.value}
                  onChange={() => setRelease(choice.value)}
                  aria-describedby={`${id}-hint-${choice.value}`}
                  className="mt-0.5 size-5 shrink-0 accent-foreground"
                />
                <span className={T.bodyS}>
                  <span className="font-medium">{choice.label}</span>
                  <span id={`${id}-hint-${choice.value}`} className="block text-muted">
                    {choice.hint}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-col gap-2">
            <label htmlFor={`${id}-minutes`} className={T.bodySStrong}>
              For how long
            </label>
            <select id={`${id}-minutes`} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={adminInputClass}>
              {STOP_CHOICES.map((choice) => (
                <option key={choice.minutes} value={choice.minutes}>
                  {choice.label}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor={`${id}-reason`} className={T.bodySStrong}>
              Reason
            </label>
            <input
              id={`${id}-reason`}
              value={reason}
              maxLength={MAX_REASON_LENGTH}
              onChange={(e) => {
                setReason(e.target.value);
                setReasonMissing(false);
              }}
              aria-required
              aria-invalid={reasonMissing || undefined}
              aria-describedby={`${id}-reason-note`}
              className={adminInputClass}
            />
            <p id={`${id}-reason-note`} className={`${T.bodyS} ${reasonMissing ? "text-danger" : "text-muted"}`}>
              {reasonMissing ? "Say why, for the event’s log." : "Kept in the event’s log. The organiser doesn’t see it."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              className="min-h-12 border px-4 py-0 font-medium leading-[1.3] tracking-[-0.0075em]"
              busy={busy}
              onClick={() => send({ release, stopMinutes: minutes })}
            >
              {busy ? "Saving…" : release ? "Stop holding and release" : "Stop holding"}
            </Button>
            {state?.stoppedUntil && (
              <Button className={adminButtonClass("outline")} busy={busy} onClick={() => send({ release: false, stopMinutes: 0 })}>
                Hold tickets again now
              </Button>
            )}
            <Button className={adminButtonClass("outline")} busy={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {done && <Notice role="status">{done}</Notice>}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}
