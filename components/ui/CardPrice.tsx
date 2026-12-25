import PriceTag from "@/components/ui/PriceTag";
import { hasEnded } from "@/lib/event-card";
import { formatCardPriceLabel, formatFeedPriceParts, isSoldOut, NO_TICKETS_LABEL, SOLD_OUT_LABEL } from "@/lib/pricing";
import type { SheltuhEvent } from "@/lib/types";

/**
 * A card's price line (docs/design/mobile-redesign.md §6.2.4): the
 * all-inclusive amount first and bold, then what it includes, quieter, on
 * the same line. An external event never names its ticket site: "Buy tickets"
 * (in the price's weight), "From A$89" when the organiser gave a price, or
 * "Free". Every tier sold out: "Sold out", in the price's
 * weight and black (words, never a colour or badge alone). With `now`, an
 * event that has ended by then is "Ended" and nothing else.
 *
 * `variant="tag"`: the event card's orange price label (PriceTag), the
 * amount alone (formatCardPriceLabel): the same all-inclusive minimum ("From
 * A$37.60", "Free", "Free + paid" when a paid ticket is on sale beside a free
 * one, an external event's "From A$89" or "Buy tickets"), without the note. A
 * card says "Sold out" and "Ended" in its tags instead, so the tag renders
 * nothing for those; "Tickets coming soon" is a quiet neutral label.
 */
export default function CardPrice({
  event,
  className = "",
  amountClassName = "font-semibold",
  now,
  variant = "line",
  fullWidth = false,
}: {
  event: SheltuhEvent;
  className?: string;
  /** The amount's weight and size (the This weekend card's is bold and a step larger than its note). */
  amountClassName?: string;
  now?: Date;
  variant?: "line" | "tag";
  /** The tag across the card (the event card). */
  fullWidth?: boolean;
}) {
  if (variant === "tag") {
    if ((now && hasEnded(event, now)) || isSoldOut(event)) return null;
    const amount = formatCardPriceLabel(event);
    return amount ? (
      <PriceTag fullWidth={fullWidth} className={className}>{amount}</PriceTag>
    ) : (
      <PriceTag tone="neutral" fullWidth={fullWidth} className={className}>
        {NO_TICKETS_LABEL}
      </PriceTag>
    );
  }
  if (now && hasEnded(event, now)) {
    return (
      <p className={`${amountClassName} text-muted ${className}`.trim()}>
        Ended
      </p>
    );
  }
  if (isSoldOut(event)) {
    return (
      <p className={`${amountClassName} text-foreground ${className}`.trim()}>
        {SOLD_OUT_LABEL}
      </p>
    );
  }
  const parts = formatFeedPriceParts(event);
  if (!parts) {
    return (
      <p className={`${amountClassName} ${className}`.trim()}>
        {NO_TICKETS_LABEL}
      </p>
    );
  }
  if (!parts.note) {
    // An amount with no note (an external event's "Free", "From A$89" or "Buy tickets"), in the price's weight.
    return (
      <p className={`${amountClassName} ${className}`.trim()}>
        {parts.amount}
      </p>
    );
  }
  return (
    <p className={className}>
      <span className={`${amountClassName} tabular-nums`}>{parts.amount}</span>{" "}
      <span className="text-muted">
        <LastWordsTogether text={parts.note} />
      </span>
    </p>
  );
}

/**
 * The note with its last two words kept on one line, so "fee" never sits
 * alone ("incl. booking fee" wraps as "incl. / booking fee"). The rest can
 * still wrap: a whole-note nowrap would overflow a 134px grid card. The
 * spaces stay ordinary spaces, so the text reads (and matches) as before.
 */
function LastWordsTogether({ text }: { text: string }) {
  const words = text.split(" ");
  if (words.length < 3) return <span className="whitespace-nowrap">{text}</span>;
  return (
    <>
      {words.slice(0, -2).join(" ")} <span className="whitespace-nowrap">{words.slice(-2).join(" ")}</span>
    </>
  );
}
