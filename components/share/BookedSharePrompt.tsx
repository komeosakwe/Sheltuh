"use client";

import { useEffect, useId, useRef } from "react";
import { LinkQr, orderShareEvent, Status, StoryPreview, useStoryShare, type StoryShareEvent } from "@/components/share/StoryShare";
import { usePageOrigin } from "@/components/tickets/TicketCalendarCard";
import { buttonClass } from "@/components/ui/Button";
import { CloseIcon } from "@/components/ui/Sheet";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { useMinuteNow } from "@/components/ui/useMinuteNow";
import { useModalDialog } from "@/components/ui/useModalDialog";
import type { CustomerOrder } from "@/lib/api/types";
import type { SheltuhEvent } from "@/lib/types";

/**
 * "You’re going.": what a buyer sees the moment their order is confirmed, over their ticket page (the app's E5 screen,
 * on black). It says they're booked, shows the story card and shares it in one tap; ✕, Escape or "View your ticket"
 * leaves their ticket, focused. Once per order, only in the tab that bought it (lib/share-prompt.ts), and only for an
 * event the ticket page's own share box is offered for (orderShareEvent). It names the email the tickets went to, so a
 * mistyped one is noticed. What it shares is the event's public card and link: nothing of the order.
 *
 * - On a phone or tablet, Share to story opens the share sheet with the card, downloaded ahead of the tap. Where the
 *   browser can't share a file, it saves the image and copies the link instead, as the share screen does.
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
  return <PromptDialog event={shareEvent} ready={eventSettled} title={order.eventTitle} ticketCount={order.tickets.length} sentTo={order.email ?? order.maskedEmail} onClose={onClose} />;
}

function PromptDialog({
  event,
  ready,
  title,
  ticketCount,
  sentTo,
  onClose,
}: {
  event: StoryShareEvent;
  ready: boolean;
  title: string;
  ticketCount: number;
  /** Where the tickets were emailed, as the page behind says it: a mistyped address has to be seen here too. */
  sentTo: string | undefined;
  onClose: () => void;
}) {
  const { ref, scrimProps, keyProps, close } = useModalDialog(true);
  const id = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const origin = usePageOrigin();
  const wide = useMediaQuery("(min-width: 48rem)", true);
  const touch = useMediaQuery("(pointer: coarse)");
  const tall = useMediaQuery("(min-height: 48rem)");
  const medium = useMediaQuery("(min-height: 40rem)");
  const phone = !wide || touch;
  const share = useStoryShare(event, { prepare: phone && ready });

  // The dialog opens on its heading, so "You're going" is what's read first, not the ✕.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // On phones the card gives way to the words and buttons on a short screen.
  const cardWidth = wide ? 270 : tall ? 216 : medium ? 160 : 112;
  const several = ticketCount > 1;

  const words = (
    <>
      {/* Focused by script (tabIndex -1): not a control, so no focus ring (`!`: the global ring is unlayered). */}
      <h2 id={`${id}-title`} ref={headingRef} tabIndex={-1} className="heading-ticket focus:outline-none!">
        You’re going.
      </h2>
      <p id={`${id}-booked`} className="body-m break-words text-muted">
        {several ? `Your ${ticketCount} tickets to ${title} are booked.` : `Your ticket to ${title} is booked.`}{" "}
        {phone ? "Post the card to your story." : "Stories are posted from your phone: download the card here, or scan to open it there."}
      </p>
      {sentTo && (
        <p id={`${id}-sent`} className="body-s wrap-anywhere text-muted">
          {several ? "Tickets" : "Ticket"} sent to {sentTo}.
        </p>
      )}
    </>
  );

  return (
    <dialog
      ref={ref}
      data-surface="ink"
      data-booked-share=""
      aria-labelledby={`${id}-title`}
      aria-describedby={sentTo ? `${id}-booked ${id}-sent` : `${id}-booked`}
      onClose={onClose}
      {...scrimProps}
      {...keyProps}
      className="max-h-dvh overflow-y-auto p-0 backdrop:bg-ink/60 max-md:m-0 max-md:h-dvh max-md:w-full max-md:max-w-none md:m-auto md:w-171.5 md:rounded-sheet print:hidden"
    >
      <div className="relative flex min-h-full flex-col items-center justify-center gap-4 px-4 pt-16 pb-4 md:flex-row md:items-center md:gap-8 md:p-8">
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
            <StoryPreview event={event} template={share.template} width={cardWidth} />
          ) : (
            <div aria-hidden="true" className="bg-surface" style={{ width: cardWidth, height: (cardWidth * 16) / 9 }} />
          )}
        </div>

        <div className="flex w-full min-w-0 flex-1 flex-col gap-4 max-md:flex-none md:gap-6">
          {wide && <div className="flex flex-col gap-2 pr-14">{words}</div>}
          <div className="flex flex-col gap-2">
            {phone ? (
              <button type="button" onClick={() => void share.shareToInstagram()} className={buttonClass("signal", "md", "w-full")}>
                Share to story
              </button>
            ) : (
              <a href={share.image} download={share.fileName} className={buttonClass("signal", "md", "w-full")}>
                Download image
              </a>
            )}
            <div className="flex flex-wrap gap-2">
              {phone && (
                <button type="button" onClick={share.save} className={buttonClass("outline", "md", "flex-1 px-2")}>
                  Save image
                </button>
              )}
              <button type="button" onClick={() => void share.copyLink()} className={buttonClass("outline", "md", "flex-1 px-2")}>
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
          <button
            type="button"
            onClick={close}
            className="label-button inline-flex min-h-11 items-center justify-center self-center px-4 underline underline-offset-4 hover:no-underline md:self-start md:px-0"
          >
            {several ? "View your tickets" : "View your ticket"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
