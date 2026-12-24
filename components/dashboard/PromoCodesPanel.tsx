"use client";

import { useEffect, useRef, useState } from "react";
import PromoCodeForm from "@/components/dashboard/promo-codes/PromoCodeForm";
import PromoCodeRow from "@/components/dashboard/promo-codes/PromoCodeRow";
import { promoTickets } from "@/components/dashboard/promo-codes/promo-code-draft";
import { promoErrorText } from "@/components/dashboard/promo-codes/promo-code-errors";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import type { GetToken } from "@/lib/api/client";
import { listPromoCodes } from "@/lib/api/promo-codes";
import { MAX_PROMO_CODES_PER_EVENT, type EventRecord, type PromoCode } from "@/lib/api/types";
import { eventZone } from "@/lib/format";

/** Why this event can't have a new code, or null. The server decides; this only saves a form that can't work. */
function whyNoNewCodes(event: EventRecord, paidTickets: number): string | null {
  if (event.seating || event.ticketTypes.some((ticket) => ticket.seated)) return "Not available with reserved seating.";
  if (Date.parse(event.endsAt) <= new Date().getTime()) return "This event has ended, so it can’t have new codes.";
  if (paidTickets === 0) return "Promo codes are for paid tickets. Add one and save it first.";
  return null;
}

/**
 * The Manage event page's Promo codes panel (docs/architecture.md, "Promo
 * codes"): the event's codes, newest first, and a form for a new one. It makes
 * its own requests and saves at once, so it sits outside the event's form. It
 * works whatever state the event is in, a live one included. `event` is the
 * event as saved: a ticket not saved yet can't have a code.
 *
 * The codes are read each time the panel opens (`open`), as orders move their
 * numbers on; the ones already read stay up meanwhile.
 */
export default function PromoCodesPanel({ event, open, getToken }: { event: EventRecord; open: boolean; getToken: GetToken }) {
  const [codes, setCodes] = useState<PromoCode[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  // Bumped by every change made here, so a list asked for before one doesn't undo it.
  const changes = useRef(0);
  const newRef = useRef<HTMLButtonElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<"new" | "form" | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const before = changes.current;
    listPromoCodes(event.eventId, getToken).then(
      (result) => {
        if (cancelled) return;
        setLoadError(null);
        if (changes.current === before) setCodes(result.items);
      },
      (err: unknown) => {
        if (!cancelled) setLoadError(promoErrorText(err, "Couldn’t load your promo codes."));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [open, event.eventId, getToken, attempt]);

  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const form = topRef.current?.querySelector<HTMLElement>("[data-promo-form] input");
    (target === "new" ? (newRef.current ?? form) : form)?.focus();
  });

  function announce(text: string) {
    // The same words again must still be read out: a trailing no-break space changes the region's text.
    setAnnouncement((prev) => (prev === text ? `${text}\u00a0` : text));
  }

  const tickets = promoTickets(event);
  const blocked = whyNoNewCodes(event, tickets.length);
  const full = codes !== null && codes.length >= MAX_PROMO_CODES_PER_EVENT;
  const showForm = codes !== null && !blocked && !full && (codes.length === 0 || adding);
  const timeZone = eventZone(event.timeZone);

  function created(code: PromoCode) {
    changes.current += 1;
    setCodes((prev) => [code, ...(prev ?? [])]);
    setAdding(false);
    pendingFocus.current = "new";
    announce(`${code.code} created.`);
  }

  function changed(code: PromoCode) {
    changes.current += 1;
    setCodes((prev) => prev?.map((other) => (other.promoCodeId === code.promoCodeId ? code : other)) ?? null);
  }

  function deleted(code: PromoCode) {
    changes.current += 1;
    setCodes((prev) => prev?.filter((other) => other.promoCodeId !== code.promoCodeId) ?? null);
    pendingFocus.current = "new";
    announce(`${code.code} deleted.`);
  }

  return (
    <div ref={topRef} data-promo-codes="" className="flex flex-col gap-6">
      <p className="body-s text-muted">
        The discount comes out of your share. The booking fee is worked out on the discounted price.
      </p>

      {loadError && (
        <div className="flex flex-col items-start gap-3">
          <Notice tone="danger" role="alert">
            {loadError}
          </Notice>
          <Button
            variant="outline"
            onClick={() => {
              setLoadError(null);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {codes === null && !loadError && open && <LoadingState text="Loading promo codes…" />}

      {codes !== null && (
        <>
          {blocked && <p className="text-sm text-foreground">{blocked}</p>}
          {!blocked && full && (
            <Notice>
              You&rsquo;ve made {MAX_PROMO_CODES_PER_EVENT} codes, the most for one event. Delete one nobody has used to make another.
            </Notice>
          )}
          {codes.length === 0 && !blocked && <p className="text-sm text-foreground">No promo codes yet.</p>}
          {codes.length > 0 && !blocked && !full && !adding && (
            <Button
              ref={newRef}
              variant="outline"
              className="self-start"
              onClick={() => {
                setAdding(true);
                pendingFocus.current = "form";
              }}
            >
              New code
            </Button>
          )}
          {showForm && (
            <PromoCodeForm
              eventId={event.eventId}
              tickets={tickets}
              timeZone={timeZone}
              getToken={getToken}
              onCreated={created}
              onRefused={() => setAttempt((n) => n + 1)}
              onCancel={
                codes.length > 0
                  ? () => {
                      setAdding(false);
                      pendingFocus.current = "new";
                    }
                  : undefined
              }
            />
          )}
          {codes.length > 0 && (
            <ul aria-label="Promo codes" className="flex flex-col divide-y divide-surface-border border-t border-surface-border pt-5">
              {codes.map((code) => (
                <PromoCodeRow
                  key={code.promoCodeId}
                  eventId={event.eventId}
                  code={code}
                  tickets={tickets}
                  timeZone={timeZone}
                  getToken={getToken}
                  onChanged={changed}
                  onDeleted={deleted}
                  announce={announce}
                />
              ))}
            </ul>
          )}
        </>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
