import Link from "next/link";
import { PAYOUTS_SETUP_HREF } from "@/components/dashboard/PayoutsRequired";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { needsPayouts } from "@/lib/organiser-event-card";

/** A link inside a card's line (the block sits above the card's own link), pressed anywhere in the 46px around its words: more of
 * it above than below, so it stops short of the card's foot line, 8px under it. */
const INLINE_LINK =
  "relative inline-block font-medium text-foreground underline underline-offset-2 after:absolute after:inset-x-0 after:-top-4.5 after:-bottom-2 after:content-[''] hover:decoration-2";

/**
 * The one line an Events tab card adds under its bar: a paid
 * draft while payouts aren't set up must have them first. Sheltüh's note on a sent-back event is the card's
 * own foot line, so it isn't repeated here. Nothing otherwise. The card
 * lifts this block above its link, so the link can be pressed.
 */
export default function EventCardDetails({ event, payoutsEnabled }: { event: OrganiserEventSummary; payoutsEnabled: boolean }) {
  if (!needsPayouts(event, payoutsEnabled)) return null;
  return (
    <p data-card-details="" className="dash-body-s text-pretty text-foreground">
      Paid tickets:{" "}
      <Link href={PAYOUTS_SETUP_HREF} className={INLINE_LINK}>
        set up payouts
      </Link>{" "}
      before you publish it.
    </p>
  );
}
