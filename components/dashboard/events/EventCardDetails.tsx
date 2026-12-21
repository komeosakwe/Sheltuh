import Link from "next/link";
import { PAYOUTS_SETUP_HREF } from "@/components/dashboard/PayoutsRequired";
import type { OrganiserEventSummary } from "@/lib/api/types";
import { needsPayouts } from "@/lib/organiser-event-card";

/** A link inside a card's line (the block sits above the card's hit area). */
const INLINE_LINK = "font-medium text-foreground underline underline-offset-2 hover:decoration-2";

/**
 * The one line an Events tab card adds under its bar for a state Latte's FINAL frames don't draw: a paid
 * draft while payouts aren't set up must have them first. Sheltüh's note on a sent-back event is the card's
 * own foot line (807:11451 "Venue address missing"), so it isn't repeated here. Nothing otherwise. The card
 * lifts this block above its hit area, so the link can be pressed.
 */
export default function EventCardDetails({ event, payoutsEnabled }: { event: OrganiserEventSummary; payoutsEnabled: boolean }) {
  if (!needsPayouts(event, payoutsEnabled)) return null;
  return (
    <p data-card-details="" className="dash-body-s px-2 text-pretty text-foreground">
      Paid tickets:{" "}
      <Link href={PAYOUTS_SETUP_HREF} className={INLINE_LINK}>
        set up payouts
      </Link>{" "}
      before you publish it.
    </p>
  );
}
