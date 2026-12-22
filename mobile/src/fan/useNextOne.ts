import { useEffect, useState } from "react";
import type { ApiClient } from "~/api/client";
import { getHostProfile } from "~/api/events";
import { hasEnded, type SheltuhEvent } from "~/shared";
import { eventCache } from "./event-cache";

/** The soonest of `upcoming` that isn't over and isn't `event` itself. */
export function soonestOther(upcoming: readonly SheltuhEvent[], event: Pick<SheltuhEvent, "id">, now: Date): SheltuhEvent | null {
  const others = upcoming.filter((other) => other.id !== event.id && !hasEnded(other, now));
  return others.reduce<SheltuhEvent | null>((first, other) => (first && Date.parse(first.startsAt) <= Date.parse(other.startsAt) ? first : other), null);
}

/**
 * What the same host has on next, for an ended event's bar (App v8 G1's "Next one"): the soonest event on their
 * public page. Null while it's read, when there's nothing on, or if it can't be read (it's an extra on the page, and
 * Follow host is there either way). `event` null: not ended, nothing is read.
 */
export function useNextOne(api: ApiClient | null, event: Pick<SheltuhEvent, "id" | "organiserId"> | null): SheltuhEvent | null {
  const id = event?.id ?? null;
  const organiserId = event?.organiserId ?? null;
  const [next, setNext] = useState<{ id: string; event: SheltuhEvent | null } | null>(null);
  useEffect(() => {
    if (!api || !id || !organiserId) return;
    const controller = new AbortController();
    const startedAt = Date.now();
    getHostProfile(api, organiserId, controller.signal).then(
      (host) => {
        if (controller.signal.aborted) return;
        eventCache.seedFromList(host.upcomingEvents, startedAt);
        setNext({ id, event: soonestOther(host.upcomingEvents, { id }, new Date(startedAt)) });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [api, id, organiserId]);
  return next && next.id === id ? next.event : null;
}
