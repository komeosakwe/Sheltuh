"use client";

import { useEffect, useId, useRef, useState } from "react";
import PromoCodeForm from "@/components/dashboard/promo-codes/PromoCodeForm";
import PromoCodeRow, { type PromoRowOpen } from "@/components/dashboard/promo-codes/PromoCodeRow";
import { promoTickets } from "@/components/dashboard/promo-codes/promo-code-draft";
import { promoErrorText } from "@/components/dashboard/promo-codes/promo-code-errors";
import { PlusIcon } from "@/components/dashboard/ui/icons";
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
 *
 * Codes that can be used now come first, then the rest under "Not running". A
 * code turned on or off stays where it is until the panel is next opened, so
 * the row never moves from under the host's finger or focus.
 */
export default function PromoCodesPanel({ event, open, getToken }: { event: EventRecord; open: boolean; getToken: GetToken }) {
  const id = useId();
  const [codes, setCodes] = useState<PromoCode[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const [openRow, setOpenRow] = useState<{ id: string; kind: PromoRowOpen } | null>(null);
  // Which group a code changed here was in before (true: running), by its id.
  const [held, setHeld] = useState<Record<string, boolean>>({});
  const [wasOpen, setWasOpen] = useState(open);
  const [announcement, setAnnouncement] = useState("");
  // Bumped by every change made here, so a list asked for before one doesn't undo it.
  const changes = useRef(0);
  const newRef = useRef<HTMLButtonElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  /**
   * Where focus goes once a change is on screen: New code, or the new code's form. It's state, set
   * with the change, so only the render that shows it acts on it: a flag in a ref could be used up
   * by an earlier render's effect still waiting to run (New code pressed straight after the list
   * appeared, on a slow device), and focus would be left on the page.
   */
  const [focusTo, setFocusTo] = useState<{ target: "new" | "form" } | null>(null);

  // Opened again: every code goes to its own group.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setHeld({});
  }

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
    if (!focusTo) return;
    const form = topRef.current?.querySelector<HTMLElement>("[data-promo-form] input");
    // With neither (the event has ended, say) the focus still stays in the panel.
    (focusTo.target === "new" ? (newRef.current ?? form ?? topRef.current) : form)?.focus();
  }, [focusTo]);

  function announce(text: string) {
    // The same words again must still be read out: a trailing no-break space changes the region's text.
    setAnnouncement((prev) => (prev === text ? `${text}\u00a0` : text));
  }

  const tickets = promoTickets(event);
  const blocked = whyNoNewCodes(event, tickets.length);
  const full = codes !== null && codes.length >= MAX_PROMO_CODES_PER_EVENT;
  const showForm = codes !== null && !blocked && !full && (codes.length === 0 || adding);
  const timeZone = eventZone(event.timeZone);

  const isRunning = (code: PromoCode) => held[code.promoCodeId] ?? code.status === "active";
  const running = codes?.filter(isRunning) ?? [];
  const notRunning = codes?.filter((code) => !isRunning(code)) ?? [];

  function created(code: PromoCode) {
    changes.current += 1;
    setCodes((prev) => [code, ...(prev ?? [])]);
    setAdding(false);
    setFocusTo({ target: "new" });
    announce(`${code.code} created.`);
  }

  function changed(code: PromoCode) {
    changes.current += 1;
    const before = codes?.find((other) => other.promoCodeId === code.promoCodeId);
    if (before) setHeld((prev) => ({ ...prev, [code.promoCodeId]: isRunning(before) }));
    setCodes((prev) => prev?.map((other) => (other.promoCodeId === code.promoCodeId ? code : other)) ?? null);
  }

  function deleted(code: PromoCode) {
    changes.current += 1;
    setCodes((prev) => prev?.filter((other) => other.promoCodeId !== code.promoCodeId) ?? null);
    setOpenRow(null);
    setFocusTo({ target: "new" });
    announce(`${code.code} deleted.`);
  }

  const list = (items: PromoCode[], headingLevel: "h3" | "h4", label: { "aria-label": string } | { "aria-labelledby": string }) => (
    <ul {...label} className="flex flex-col divide-y divide-surface-border border-t border-surface-border">
      {items.map((code) => (
        <PromoCodeRow
          key={code.promoCodeId}
          eventId={event.eventId}
          code={code}
          tickets={tickets}
          timeZone={timeZone}
          getToken={getToken}
          headingLevel={headingLevel}
          open={openRow?.id === code.promoCodeId ? openRow.kind : null}
          onOpen={(kind) => setOpenRow(kind && { id: code.promoCodeId, kind })}
          onChanged={changed}
          onDeleted={deleted}
          announce={announce}
        />
      ))}
    </ul>
  );

  return (
    <div ref={topRef} tabIndex={-1} data-promo-codes="" className="flex flex-col gap-6">
      <p className="body-s text-muted">
        Discounts come out of your share. The booking fee is worked out on the discounted price.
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
              // One main action at a time: while a code is being edited, that's its Save.
              variant={openRow?.kind === "edit" ? "outline" : "solid"}
              className="self-start"
              onClick={() => {
                setOpenRow(null);
                setAdding(true);
                setFocusTo({ target: "form" });
              }}
            >
              <PlusIcon className="size-5" />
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
                      setFocusTo({ target: "new" });
                    }
                  : undefined
              }
            />
          )}
          {running.length > 0 && list(running, "h3", { "aria-label": "Promo codes" })}
          {notRunning.length > 0 &&
            (running.length > 0 ? (
              <section className="flex flex-col gap-2">
                <h3 id={`${id}-not-running`} className="text-sm font-semibold text-foreground">
                  Not running
                </h3>
                {list(notRunning, "h4", { "aria-labelledby": `${id}-not-running` })}
              </section>
            ) : (
              list(notRunning, "h3", { "aria-label": "Promo codes" })
            ))}
        </>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
