"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api/client";
import { getOrganiserProfile } from "@/lib/api/organisers";
import { adaptPublicEvent } from "@/lib/live/adapt";
import { getSampleOrganiser, sampleOrganiserId } from "@/lib/sample-organisers";
import type { EventOrganiserRead } from "@/lib/event-page-related";
import type { SheltuhEvent } from "@/lib/types";

/**
 * What the event page knows about its organiser beyond the event's own fields, from their public
 * profile (lib/event-page-related.ts EventOrganiserRead): their upcoming events, their follower count
 * and whether they're a checked organiser; or that it's loading, or failed.
 */
export type EventOrganiserLoad = { status: "loading" } | { status: "error" } | EventOrganiserRead;

interface EventOrganiserValue {
  load: EventOrganiserLoad;
  retry: () => void;
  /** Try again was pressed after an error: `load` stays the error (so its button keeps focus) until the new read settles. */
  retrying: boolean;
}

const LOADING: EventOrganiserLoad = { status: "loading" };

const EventOrganiserContext = createContext<EventOrganiserValue | null>(null);

/**
 * One read of the event's organiser profile, shared by the "by {organiser}" line (its upcoming count),
 * the Organiser card (followers, "✓ Checked") and "More from {organiser}". With `initial` (the page's
 * server render read it: app/events/[slug]/page.tsx) it's on the page from the HTML on and isn't read
 * again. Otherwise it starts after the first paint, so the page never waits for it: live, the public
 * profile (lib/api/organisers.ts, CDN-cacheable); in the demo, the sample organiser
 * (lib/sample-organisers.ts). Never used in the editor's preview.
 */
export function EventOrganiserProvider({
  event,
  demo,
  initial,
  children,
}: {
  event: Pick<SheltuhEvent, "organiserId" | "organiserName">;
  demo: boolean;
  initial?: EventOrganiserRead;
  children: ReactNode;
}) {
  const organiserId = event.organiserId;
  const organiserName = event.organiserName;
  const [attempt, setAttempt] = useState(0);
  const key = `${organiserId ?? ""}|${organiserName}|${demo}|${attempt}`;
  const [result, setResult] = useState<{ key: string; load: EventOrganiserLoad } | null>(() =>
    initial ? { key, load: initial } : null,
  );
  // Settled for this key already (the server's read): nothing to load.
  const settled = result?.key === key;

  useEffect(() => {
    if (settled) return;
    let cancelled = false;
    const settle = (load: EventOrganiserLoad) => {
      if (!cancelled) setResult({ key, load });
    };
    if (!organiserId) {
      // The demo's sample organiser, worked out from the name (a live event always has an organiserId). After
      // the first paint, like the live read, so the server's render and the browser's agree.
      void Promise.resolve().then(() => {
        const sample = demo ? getSampleOrganiser(sampleOrganiserId(organiserName)) : null;
        settle(sample ? { status: "ready", upcoming: sample.upcoming, followerCount: null, checked: false } : { status: "none" });
      });
    } else {
      getOrganiserProfile(organiserId).then(
        (profile) =>
          settle({
            status: "ready",
            upcoming: profile.upcomingEvents.map(adaptPublicEvent),
            followerCount: typeof profile.followerCount === "number" ? profile.followerCount : null,
            checked: true,
          }),
        (err: unknown) => settle(err instanceof ApiError && err.status === 404 ? { status: "none" } : { status: "error" }),
      );
    }
    return () => {
      cancelled = true;
    };
  }, [key, settled, organiserId, organiserName, demo]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const retrying = result !== null && result.key !== key && result.load.status === "error";
  const load: EventOrganiserLoad = result?.key === key || retrying ? (result?.load ?? LOADING) : LOADING;
  const value = useMemo(() => ({ load, retry, retrying }), [load, retry, retrying]);
  return <EventOrganiserContext.Provider value={value}>{children}</EventOrganiserContext.Provider>;
}

/** The organiser's profile load; `none` outside a provider (the editor's preview has none). */
export function useEventOrganiser(): EventOrganiserValue {
  return useContext(EventOrganiserContext) ?? OUTSIDE;
}

const OUTSIDE: EventOrganiserValue = { load: { status: "none" }, retry: () => {}, retrying: false };
