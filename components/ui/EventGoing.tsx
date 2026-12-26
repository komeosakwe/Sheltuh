import GoingRow from "@/components/ui/GoingRow";
import { isApiConfigured } from "@/lib/api/client";
import { cardGoingFaces, cardHasGoingRow, cardRowGoing, cardState } from "@/lib/event-card";
import { goingFillerSource } from "@/lib/going-display";
import type { SheltuhEvent } from "@/lib/types";

/**
 * An event's going row where it's shown without the shared card: the home's banner, /swipe, and Nearby's list and
 * map card (owner, 26 Dec 2026). The cards' own rules: "N going" from three, else the filler squares and "Who’s
 * going?"; nothing once it's over or when the host switched Who's Going off. Map pins, search suggestions and ticket
 * rows don't have one.
 */
export default function EventGoing({
  event,
  now,
  onPhoto = false,
  className,
}: {
  event: SheltuhEvent;
  now: Date;
  /** Over a photo's shade: the words with no count aren't muted. */
  onPhoto?: boolean;
  className?: string;
}) {
  const going = cardRowGoing(event, isApiConfigured ? "live" : "demo");
  if (!cardHasGoingRow(event, cardState(event, now), going)) return null;
  const faces = cardGoingFaces(event, going).map((name) => ({ name }));
  return <GoingRow going={going} faces={faces} source={goingFillerSource(event)} onPhoto={onPhoto} className={className} />;
}
