"use client";

import Link from "next/link";
import { useEventOrganiser } from "@/components/events/EventOrganiserProvider";
import { eventZone, formatEventDateShort } from "@/lib/format";
import { moreFromOrganiser } from "@/lib/similar-events";
import type { SheltuhEvent } from "@/lib/types";

/**
 * Under "This event has ended.": the organiser's next event, a link to its page (SEO spec: a finished event's
 * page stays up and points to what's next). From the page's one profile read (EventOrganiserProvider), in the
 * server's HTML when it read it. Nothing while it loads, when they have nothing coming up, or if the read failed
 * ("More from {organiser}" below says so, with Try again). `now`: the page's clock.
 */
export default function NextFromOrganiser({ event, now }: { event: SheltuhEvent; now: Date }) {
  const { load } = useEventOrganiser();
  if (load.status !== "ready") return null;
  const [next] = moreFromOrganiser(event, load.upcoming, now);
  if (!next) return null;
  return (
    <p data-next-from-organiser="" className="mt-2 text-sm">
      Next from {event.organiserName}:{" "}
      <Link href={`/events/${encodeURIComponent(next.slug)}`} className="font-semibold underline underline-offset-4 hover:decoration-2">
        {next.title}
      </Link>
      , {formatEventDateShort(next.startsAt, eventZone(next.timeZone))}
    </p>
  );
}
