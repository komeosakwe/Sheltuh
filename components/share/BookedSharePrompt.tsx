"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import DotsMark from "@/components/brand/DotsMark";
import StoryFrame from "@/components/share/StoryFrame";
import { LinkQr, orderShareEvent, ShareMenuHint, Status, useStoryShare, type StoryShareEvent } from "@/components/share/StoryShare";
import { usePageOrigin } from "@/components/tickets/TicketCalendarCard";
import { buttonClass } from "@/components/ui/Button";
import { CloseIcon } from "@/components/ui/Sheet";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { useModalDialog } from "@/components/ui/useModalDialog";
import type { CustomerOrder } from "@/lib/api/types";
import { ticketStubDate } from "@/lib/ticket-times";
import type { SheltuhEvent } from "@/lib/types";

/** How long "You’re in." stays before it moves on by itself. */
export const YOURE_IN_MS = 1_800;
/** "You're in.": the heading, the event and the email rise together at 200ms, as the dots join. */
const RISE_WORDS = { "--d": "200ms" } as CSSProperties;
/** How long the share takes no taps as it replaces "You’re in.", so the second of a double tap presses nothing. */
export const SETTLE_MS = 400;

/**
 * What a buyer sees the moment their order is confirmed, over their ticket page, on black (docs/architecture.md, "The
 * share prompt after buying"), in two moments:
 *
 * 1. "You’re in.": the event, its date and where the tickets were sent. It moves on by itself after YOURE_IN_MS, or
 *    at once with a tap, Enter or Escape. Everything it says is on the next moment or the ticket, so nobody has to
 *    keep up with it.
 * 2. "Share that you’re going.": the event's story card as it'll look once posted (StoryFrame, only ever drawn here:
 *    what's shared is the card alone), and Share to story. ✕ or Escape leaves their ticket (one way out, so no second
 *    "View your ticket" that only closes it too: minimalism audit, fan #22).
 *
 * Once per order, only in the tab that bought it (lib/share-prompt.ts), and only for an event the ticket page's own
 * share box is offered for (orderShareEvent). Both moments name the email the tickets went to, so a mistyped one is
 * noticed. What it shares is the event's public card and link: nothing of the order.
 *
 * - On a phone or tablet, Share to story opens the share sheet with the card, downloaded ahead of the tap (from the
 *   first moment on), and a line under it says what to pick there. Where the browser can't share a file, it saves the image and copies the link instead.
 * - With a mouse, stories can't be posted: Download image, Copy event link, and a QR of the event's share screen.
 */
export default function BookedSharePrompt({
  order,
  event,
  eventSettled,
  onClose,
}: {
  order: CustomerOrder;
  /** The event's public page, once loaded: the card's photo. */
  event: SheltuhEvent | null;
  /** Whether `event` is the final answer (loaded, or it can't be): until then the card isn't drawn or downloaded. */
  eventSettled: boolean;
  onClose: () => void;
}) {
  const shareEvent = orderShareEvent(order, event, useMinuteNow());
  if (!shareEvent) return null;
  return (
    <PromptDialog
      event={shareEvent}
      ready={eventSettled}
      title={order.eventTitle}
      date={order.eventStartsAt ? ticketStubDate(order.eventStartsAt, order.eventTimeZone) : ""}
      ticketCount={order.tickets.length}
      sentTo={order.email ?? order.maskedEmail}
      buyerName={order.buyerName}
      onClose={onClose}
    />
  );
}

function PromptDialog({
  event,
  ready,
  title,
  date,
  ticketCount,
  sentTo,
  buyerName,
  onClose,
}: {
  event: StoryShareEvent;
  ready: boolean;
  title: string;
  /** "Sat 14 Nov". */
  date: string;
  ticketCount: number;
  /** Where the tickets were emailed, as the page behind says it: a mistyped address has to be seen here too. */
  sentTo: string | undefined;
  buyerName: string | undefined;
  onClose: () => void;
}) {
  const { ref, scrimProps, keyProps, close } = useModalDialog(true);
  const id = useId();
  const [moment, setMoment] = useState<"in" | "share">("in");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const sharedAt = useRef<number | null>(null);
  /** The moment the press now under way began on: one held across the change isn't a press on what took its place. */
  const pressedOn = useRef<"in" | "share" | null>(null);
  const origin = usePageOrigin();
  const wide = useMediaQuery("(min-width: 48rem)", true);
  const touch = useMediaQuery("(pointer: coarse)");
  const tall = useMediaQuery("(min-height: 48rem)");
  const medium = useMediaQuery("(min-height: 40rem)");
  const phone = !wide || touch;
  const share = useStoryShare(event, { prepare: phone && ready });

  useEffect(() => {
    if (moment !== "in") return;
    const timer = setTimeout(() => setMoment("share"), YOURE_IN_MS);
    return () => clearTimeout(timer);
  }, [moment]);

  // Each moment opens on its heading, so that's what's read first, not the ✕, and focus never falls out of the dialog
  // as the first moment goes. A phone's Back closes a dialog whatever the page says: the first moment opens it again.
  useEffect(() => {
    if (ref.current && !ref.current.open) ref.current.showModal();
    headingRef.current?.focus();
    if (moment === "share") sharedAt.current = performance.now();
  }, [moment, ref]);

  const several = ticketCount > 1;
  const sent = sentTo && (
    <p id={`${id}-sent`} className="body-s wrap-anywhere text-muted">
      {several ? "Tickets" : "Ticket"} sent to {sentTo}.
    </p>
  );
  // Focused by script (tabIndex -1): not a control, so no focus ring (`!`: the global ring is unlayered).
  const heading = (words: string, className: string) => (
    <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1} className={`normal-case focus:outline-none! ${className}`}>
      {words}
    </h2>
  );

  // On phones the card gives way to the words and buttons on a short screen: at 320 × 568, and as each size starts, it
  // all fits without scrolling.
  const cardWidth = wide ? 270 : tall ? 228 : medium ? 156 : 116;
  const words = (
    <>
      {/* No line explaining Download image and the QR code: they say it themselves (minimalism audit, fan #42). */}
      {heading("Share that you’re going.", "display-m text-2xl md:text-3xl")}
      {sent}
    </>
  );

  return (
    <dialog
      ref={ref}
      data-surface="ink"
      data-booked-share={moment}
      aria-labelledby={`${id}-title`}
      aria-describedby={[moment === "in" ? `${id}-event` : "", sentTo ? `${id}-sent` : ""].filter(Boolean).join(" ") || undefined}
      onClose={moment === "in" ? () => setMoment("share") : onClose}
      {...(moment === "in" ? { onClick: () => setMoment("share") } : scrimProps)}
      onPointerDownCapture={() => {
        pressedOn.current = moment;
      }}
      onClickCapture={(e) => {
        const from = pressedOn.current;
        pressedOn.current = null;
        // No detail: from the keyboard or assistive tech, so on this control and no other.
        if (moment === "in" || e.detail === 0) return;
        const settled = sharedAt.current !== null && performance.now() - sharedAt.current >= SETTLE_MS;
        if (settled && from !== "in") return;
        e.preventDefault();
        e.stopPropagation();
      }}
      onCancel={keyProps.onCancel}
      onKeyDown={(e) => {
        if (moment === "in" && (e.key === "Enter" || e.key === "Escape")) {
          e.preventDefault();
          setMoment("share");
        } else keyProps.onKeyDown(e);
      }}
      className="max-h-dvh overflow-y-auto p-0 backdrop:bg-ink/60 max-md:m-0 max-md:h-dvh max-md:w-full max-md:max-w-none md:m-auto md:w-171.5 md:rounded-sheet print:hidden"
    >
      {moment === "in" ? (
        <div className="relative flex min-h-full flex-col items-center justify-center gap-3 px-6 py-16 text-center md:min-h-136">
          {/* The dots join (docs/design/motion.md, "You're in"): they fade in a dot apart and slide together once, and
              the words rise together from 200ms, so the details get all the time the moment has to be read. Reduced
              motion: the dots joined and still, and nothing animates. */}
          <DotsMark size="lg" joined data-booked-dots="" className="dots-arrive dots-join mb-3 text-signal" />
          <div className="rise flex max-w-full flex-col gap-3" style={RISE_WORDS}>
            {heading("You’re in.", "display-l")}
          </div>
          <div className="rise flex max-w-full flex-col gap-3" style={RISE_WORDS}>
            <p id={`${id}-event`} className="body-m wrap-anywhere text-foreground">
              {[title, date].filter(Boolean).join(", ")}
            </p>
            {sent}
          </div>
          {/* The whole screen moves on with a tap (the dialog's own click); this is that, for assistive tech. */}
          <button type="button" aria-label="Continue" className="absolute inset-0 size-full -outline-offset-4" />
        </div>
      ) : (
        <div className="relative flex min-h-full flex-col items-center justify-center gap-4 px-4 pt-16 pb-4 md:min-h-136 md:flex-row md:items-center md:gap-8 md:p-8">
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="absolute top-4 right-4 inline-flex size-11 items-center justify-center rounded-control border border-surface-border bg-card hover:bg-surface"
          >
            <CloseIcon className="size-6" />
          </button>

          {!wide && <div className="flex w-full flex-col gap-2 text-center">{words}</div>}

          <div className="shrink-0 overflow-hidden rounded-card">
            {ready ? (
              <StoryFrame event={event} template={share.template} width={cardWidth} name={buyerName} />
            ) : (
              <div aria-hidden="true" className="bg-surface" style={{ width: cardWidth, height: (cardWidth * 16) / 9 }} />
            )}
          </div>

          <div className="flex w-full min-w-0 flex-1 flex-col gap-4 max-md:flex-none md:gap-6">
            {wide && <div className="flex flex-col gap-2 pr-14">{words}</div>}
            <div className="flex flex-col gap-2">
              {phone ? (
                <>
                  <button
                    type="button"
                    aria-describedby={share.opensShareMenu ? `${id}-menu` : undefined}
                    onClick={() => void share.shareToInstagram()}
                    className={buttonClass("signal", "md", "w-full")}
                  >
                    Share to story
                  </button>
                  {share.opensShareMenu && <ShareMenuHint id={`${id}-menu`} />}
                </>
              ) : (
                <a href={share.image} download={share.fileName} className={buttonClass("signal", "md", "w-full")}>
                  Download image
                </a>
              )}
              <div className="flex flex-wrap gap-2">
                {phone && (
                  <button type="button" onClick={share.save} className={quietClass}>
                    Save image
                  </button>
                )}
                <button type="button" onClick={() => void share.copyLink()} className={quietClass}>
                  Copy event link
                </button>
              </div>
            </div>
            <Status>{share.status}</Status>
            {!phone && origin && (
              <div className="flex items-center gap-4 rounded-xl border border-surface-border p-4">
                <LinkQr url={`${origin}/events/${encodeURIComponent(event.slug)}/share`} label="QR code to open this on your phone" />
                <div className="flex min-w-0 flex-col gap-2">
                  <p className="text-sm leading-[1.3] font-medium">Open on your phone</p>
                  <p className="body-s text-muted">Scan to share straight to your story.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  );
}

/** Save image and Copy event link: quieter than Share to story, as the ✕ is drawn. */
const quietClass = "label-button inline-flex min-h-11 flex-1 items-center justify-center rounded-control border border-surface-border bg-card px-2 hover:bg-surface";
