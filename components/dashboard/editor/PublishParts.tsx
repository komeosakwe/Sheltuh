"use client";

import type { Ref } from "react";
import DotsMark from "@/components/brand/DotsMark";
import { Button, ButtonLink } from "@/components/ui/Button";
import EventCard from "@/components/ui/EventCard";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { PUBLISH_REVIEW_GENERAL, PUBLISH_REVIEW_REASON_TEXT, type PublishReviewReason } from "@/lib/organiser-events";
import type { SheltuhEvent } from "@/lib/types";

export const PUBLISH_CONFIRM_ID = "publish-confirm";
export const PUBLISH_REFUSAL_ID = "publish-refusal";
export const PUBLISH_OUTCOME_ID = "publish-outcome";

/** What an organiser can't change on a live event (the live edit takes none of these: LiveEventUpdateInput). */
const LOCKED_ONCE_LIVE = "name, photo, date, venue, prices or refunds";

/** What an organiser's publish did (POST /api/events/{id}/publish): it went live, or to the review queue. */
export type PublishOutcome = { kind: "published"; slug: string } | { kind: "review"; reason: PublishReviewReason | null };

/**
 * The question before an organiser publishes (docs: "Approved organisers
 * publish now"): what happens, so it's never a surprise. Going live: at once
 * (unless the server sends it to review), followers emailed (which can't be
 * undone), and what can't be changed here afterwards.
 * When it's known to go to review instead (`reason`), it says why and that it
 * goes live once approved. Escape or Cancel closes it (back to Publish…).
 */
export function PublishConfirm({
  reason,
  busy,
  describedBy,
  cancelRef,
  onConfirm,
  onCancel,
}: {
  reason: PublishReviewReason | null;
  busy: boolean;
  /** The payouts hint or refusal, when there is one: the confirm button names it as Publish… did. */
  describedBy: string | undefined;
  cancelRef: Ref<HTMLButtonElement>;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const questionId = `${PUBLISH_CONFIRM_ID}-question`;
  const detailsId = `${PUBLISH_CONFIRM_ID}-details`;
  const review = reason !== null;
  return (
    <div
      id={PUBLISH_CONFIRM_ID}
      role="group"
      aria-labelledby={questionId}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.preventDefault();
          onCancel();
        }
      }}
      className="flex flex-col gap-3 border-l-2 border-foreground py-1 pl-4 text-sm text-foreground"
    >
      <p id={questionId} className="font-semibold">
        {review ? "Send this event for review?" : "Publish this event now?"}
      </p>
      <ul id={detailsId} className="flex list-disc flex-col gap-1 pl-5 text-muted">
        {review ? (
          <>
            <li>{PUBLISH_REVIEW_REASON_TEXT[reason]}</li>
            <li>It goes live once it&rsquo;s approved, and your followers are emailed then.</li>
            <li>You can&rsquo;t edit it while it&rsquo;s waiting.</li>
          </>
        ) : (
          <>
            <li>What&rsquo;s on screen is saved and goes live straight away, unless Sheltüh needs to check it first.</li>
            <li>Your followers are emailed about it. Emails can&rsquo;t be unsent.</li>
            <li>
              You can still edit the description and a few other details. To change its {LOCKED_ONCE_LIVE}, you&rsquo;d
              contact Sheltüh.
            </li>
          </>
        )}
      </ul>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="solid"
          busy={busy}
          onClick={onConfirm}
          aria-describedby={[detailsId, describedBy].filter(Boolean).join(" ")}
          className="min-h-11 w-fit"
        >
          {busy ? (review ? "Sending…" : "Publishing…") : review ? "Send for review" : "Publish now"}
        </Button>
        <Button ref={cancelRef} variant="outline" busy={busy} onClick={onCancel} className="min-h-11 w-fit">
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * What the publish did, focused so it's read, over the live event's editor or
 * in place of a form that's now locked: live (with its public page, and what
 * can still change here), or sent for review and why
 * (lib/organiser-events.ts; the general reason when it isn't known here).
 */
export function PublishOutcomeView({
  outcome,
  editable = false,
  event,
  ref,
}: {
  outcome: PublishOutcome;
  /** Published, and the page is now the live event's editor (its Save changes is there). */
  editable?: boolean;
  /**
   * The event as it's listed (the editor's preview of it): published, its own card rises into the panel and the dots
   * beside "Published" join once (docs/design/motion.md, "Event is live"). Never for review: nothing's live yet.
   */
  event?: SheltuhEvent;
  ref: Ref<HTMLDivElement>;
}) {
  const titleId = `${PUBLISH_OUTCOME_ID}-title`;
  const textId = `${PUBLISH_OUTCOME_ID}-text`;
  const published = outcome.kind === "published";
  return (
    <div
      ref={ref}
      id={PUBLISH_OUTCOME_ID}
      tabIndex={-1}
      role="group"
      aria-labelledby={titleId}
      aria-describedby={textId}
      data-publish-outcome={outcome.kind}
      className="flex flex-col items-start gap-3 rounded-card border border-foreground bg-card p-4 text-foreground outline-offset-2 sm:p-5"
    >
      <h2 id={titleId} className="font-heading flex items-center gap-3 text-xl">
        {/* Decorative (aria-hidden): the dots join once, as the card rises. Reduced motion: joined and still. */}
        {published && <DotsMark size="md" joined data-publish-dots="" className="dots-join text-signal" />}
        {published ? "Published" : "Sent for review"}
      </h2>
      {published ? (
        <>
          <p id={textId} className="text-sm">
            It&rsquo;s live on Sheltüh now, and your followers are being emailed about it.
          </p>
          <ButtonLink href={`/events/${encodeURIComponent(outcome.slug)}`} variant="solid" className="min-h-11 w-fit">
            View your event page
          </ButtonLink>
          {event && (
            // A picture of the listing, not a second way to it (View your event page is, above it): inert, so it's
            // neither a tab stop nor read twice; its caption says what it is. Nothing waits for the rise.
            <figure data-publish-preview="" className="rise flex w-full max-w-sm flex-col gap-2">
              <figcaption className="text-xs text-muted">How it looks in listings</figcaption>
              <div inert>
                <EventCard event={event} showSave={false} />
              </div>
            </figure>
          )}
          <p className="text-sm text-muted">
            {editable
              ? `You can still edit the description and a few other details here. To change its ${LOCKED_ONCE_LIVE},`
              : "It can’t be edited here now. To change something,"}{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} className="text-accent underline underline-offset-2">
              contact Sheltüh
            </a>
            .
          </p>
        </>
      ) : (
        <>
          <p id={textId} className="text-sm">
            {outcome.reason ? PUBLISH_REVIEW_REASON_TEXT[outcome.reason] : PUBLISH_REVIEW_GENERAL}
          </p>
          <p className="text-sm text-muted">
            It goes live once it&rsquo;s approved, and your followers are emailed then. You can&rsquo;t edit it
            while it&rsquo;s waiting.
          </p>
        </>
      )}
    </div>
  );
}
