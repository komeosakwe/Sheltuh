"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useSyncExternalStore } from "react";
import NotFoundMessage from "@/components/NotFoundMessage";
import { StoryShareDesktop, StoryShareScreen, storyShareEvent } from "@/components/share/StoryShare";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { ApiError } from "@/lib/api/client";
import { getPublicEventBySlug } from "@/lib/api/public-events";
import { adaptPublicEvent } from "@/lib/live/adapt";
import type { SheltuhEvent } from "@/lib/types";

type Loaded = { slug: string; attempt: number } & ({ event: SheltuhEvent } | { failed: "missing" | "error" });

/** The event's public page (live): the event, or why there isn't one (gone: a 404; anything else: try again). */
function useShareEvent(slug: string | null, attempt: number) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    getPublicEventBySlug(slug)
      .then((event) => {
        if (!cancelled) setLoaded({ slug, attempt, event: adaptPublicEvent(event) });
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoaded({ slug, attempt, failed: err instanceof ApiError && err.status === 404 ? "missing" : "error" });
      });
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);
  return loaded && loaded.slug === slug && loaded.attempt === attempt ? loaded : null;
}

const WIDE = "(min-width: 48rem)";
function subscribe(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(WIDE);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
const wideSnapshot = () => typeof window.matchMedia === "function" && window.matchMedia(WIDE).matches;

/**
 * The share screen on its own address (/events/{slug}/share; Latte's "Share page Mobile", 805:8938): where the
 * desktop dialog's "Open on your phone" QR leads. A layer over the whole page (no site header), as the frame draws
 * it; ✕ goes back to the page of ours that led here, or else to the event's page. From 768, the dialog's layout, centred.
 * The event is the demo's sample (`demo`) or, live, the event's public page (as the ticket pages load it).
 */
export default function EventSharePage({ slug, demo = null }: { slug: string; demo?: SheltuhEvent | null }) {
  const router = useRouter();
  const titleId = useId();
  const [attempt, setAttempt] = useState(0);
  const live = useShareEvent(demo ? null : slug, attempt);
  const event = demo ?? (live && "event" in live ? live.event : null);
  const failed = !demo && live && "failed" in live ? live.failed : null;
  const wide = useSyncExternalStore(subscribe, wideSnapshot, () => false);
  const close = () => {
    // Back only to a page of ours (a scanned QR opens this in a fresh tab, whose history is someone else's).
    let fromHere = false;
    try {
      fromHere = document.referrer !== "" && new URL(document.referrer).origin === window.location.origin;
    } catch {
      fromHere = false;
    }
    if (fromHere && window.history.length > 1) router.back();
    else router.push(`/events/${encodeURIComponent(slug)}`);
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      // Named by the screen's own heading once it's there; "Share" while loading or when the event isn't found.
      aria-labelledby={event || failed === "error" ? titleId : undefined}
      aria-label={event || failed === "error" ? undefined : "Share"}
      className="fixed inset-0 z-50 overflow-y-auto bg-card md:flex md:items-center md:justify-center md:bg-ink/60">
      {failed === "missing" ? (
        <NotFoundMessage />
      ) : failed === "error" ? (
        <div className="flex flex-col items-start gap-6 px-5 py-20">
          <h2 id={titleId} className="display-md">
            Couldn&rsquo;t load this event
          </h2>
          <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      ) : !event ? (
        <LoadingState text="Loading the event…" />
      ) : wide ? (
        <div className="rounded-sheet bg-card">
          <StoryShareDesktop event={storyShareEvent(event)} onClose={close} titleId={titleId} />
        </div>
      ) : (
        <StoryShareScreen event={storyShareEvent(event)} onClose={close} titleId={titleId} />
      )}
    </div>
  );
}
