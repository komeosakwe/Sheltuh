"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import EventDetailsView from "@/components/EventDetailsView";
import EventPageLoading from "@/components/events/EventPageLoading";
import NotFoundMessage from "@/components/NotFoundMessage";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { ApiError } from "@/lib/api/client";
import { getPublicEventBySlug, type PublicEvent } from "@/lib/api/public-events";
import type { EventPageRelated } from "@/lib/event-page-related";
import { adaptPublicEvent } from "@/lib/live/adapt";
import type { SheltuhEvent } from "@/lib/types";

type State =
  | { status: "loading" }
  | { status: "not-found" }
  | { status: "error"; message: string }
  | { status: "loaded"; event: SheltuhEvent };

/** The tab's title for each state; while loading, the route's own ("Sheltüh") stays. */
function documentTitle(state: State, initial: InitialEvent | undefined): string | null {
  if (state.status === "loaded") {
    // The server's own title (its metadata's: an event sharing its title with another names its place and date),
    // while the event's title is the one it was made for.
    if (initial?.pageTitle && state.event.title === initial.event.title) return initial.pageTitle;
    return `${state.event.title} — Sheltüh`;
  }
  if (state.status === "not-found") return "Event not found — Sheltüh";
  if (state.status === "error") return "Couldn’t load event — Sheltüh";
  return null;
}

/**
 * The published event the server rendered the page with (app/events/[slug]/page.tsx), as
 * GET /api/events/slug/{slug} answers it, and the time it was read: the clock that render used.
 */
export interface InitialEvent {
  event: PublicEvent;
  renderedAt: number;
  /** The page's title as its metadata has it (lib/share-metadata.ts eventPageTitle). */
  pageTitle?: string;
  /** The rows under the details, as that render read them (lib/event-page-related.ts). */
  related?: EventPageRelated;
}

const neverChanges = () => () => {};

/**
 * True on the server and for the render that takes over its HTML, false ever after (and from the start for a page
 * rendered in the browser): useSyncExternalStore's server snapshot.
 */
function useHydrating(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => false,
    () => true,
  );
}

/**
 * An event page in live mode, with loading, not-found and error states
 * (docs/design/brand-direction-one.md §6.14). The document title follows the
 * state. "Try again" keeps the error on screen while it retries, so focus
 * stays on the button; if the retry gets the page (or a 404), focus moves to
 * its heading.
 *
 * With `initial` (a published event the server read), the event is on the
 * page from the server's HTML on, so a search engine reads it without running
 * this. The browser still loads the event as before, and that answer replaces
 * the server's copy: what's left to buy is never older than the API's answer.
 * A 404 then takes the event off the page (it was unpublished since); any
 * other failure leaves the server's copy up, since there is an event to show.
 * Without `initial` it loads in the browser from a loading state, as it
 * always has.
 */
export default function LiveEventDetails({ slug, initial }: { slug: string; initial?: InitialEvent }) {
  const [state, setState] = useState<State>(() =>
    initial ? { status: "loaded", event: adaptPublicEvent(initial.event) } : { status: "loading" },
  );
  // While the server's HTML is taken over, time-dependent parts (ended, a refund deadline) are read against the
  // server's clock, so they match that HTML whatever its age; straight after, against the real one.
  const hydrating = useHydrating();
  const now = hydrating && initial ? initial.renderedAt : undefined;
  // Bumped by "Try again" to re-run the load.
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  // Each failure renders a new alert, so a repeat failure is announced again.
  const [failures, setFailures] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  // Set by "Try again" to the state on screen when it was pressed: once a newer state has settled,
  // focus moves to its heading. Keyed to that state, not a plain flag, because the effects of the
  // render on screen can still be pending when the click lands (a fast press, a slow device), and
  // they run first: they must not take the retry's focus for themselves.
  const focusHeadingAfter = useRef<State | null>(null);

  useEffect(() => {
    let cancelled = false;
    getPublicEventBySlug(slug)
      .then((event) => {
        if (cancelled) return;
        setState({ status: "loaded", event: adaptPublicEvent(event) });
        setRetrying(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 404) {
          setState({ status: "not-found" });
        } else {
          const message = err instanceof Error ? err.message : "Couldn’t load this event.";
          // An event already on the page (the server's copy) stays: the error is for a page with nothing to show.
          setState((prev) => (prev.status === "loaded" ? prev : { status: "error", message }));
          setFailures((n) => n + 1);
        }
        setRetrying(false);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  // The buyer's own held tickets were just released, or a checkout refused as what's on sale has changed: it's read again, past the CDN's copy from before,
  // in place (the page and their choice stay). If that fails (false) the page stays as it was.
  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const event = adaptPublicEvent(await getPublicEventBySlug(slug, { fresh: crypto.randomUUID() }));
      setState((prev) => (prev.status === "loaded" && prev.event.id === event.id ? { status: "loaded", event } : prev));
      return true;
    } catch {
      return false;
    }
  }, [slug]);

  const title = documentTitle(state, initial);
  useEffect(() => {
    if (!title) return;
    document.title = title;
    // Next streams the route's own metadata (title "Sheltüh") into <head> once
    // generateMetadata resolves, which can land after this: put ours back.
    const observer = new MutationObserver(() => {
      if (document.title !== title) document.title = title;
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);

  useEffect(() => {
    if (retrying || focusHeadingAfter.current === null || focusHeadingAfter.current === state) return;
    focusHeadingAfter.current = null;
    // Failed again: focus is still on "Try again", where it should stay.
    if (state.status === "error") return;
    const heading = rootRef.current?.querySelector<HTMLHeadingElement>("h1");
    if (!heading) return;
    if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
    heading.focus();
  }, [state, retrying]);

  function retry() {
    focusHeadingAfter.current = state;
    setRetrying(true);
    setAttempt((n) => n + 1);
  }

  if (state.status === "loading") return <EventPageLoading />;

  return (
    <div ref={rootRef}>
      {state.status === "not-found" ? (
        <NotFoundMessage />
      ) : state.status === "error" ? (
        <div className="mx-auto flex max-w-6xl *:max-w-2xl flex-col items-start gap-6 px-5 py-20 sm:px-8">
          <h1 className="display-md">Couldn&rsquo;t load this event</h1>
          <Notice key={failures} tone="danger" role="alert">
            {state.message}
          </Notice>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <Button variant="outline" size="lg" busy={retrying} onClick={retry}>
              {retrying ? "Trying again…" : "Try again"}
            </Button>
            <Link href="/" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
              Back to all events
            </Link>
          </div>
          <p role="status" className="sr-only">
            {retrying ? "Trying again…" : ""}
          </p>
        </div>
      ) : (
        // A page of its own per event: another date of the same event never keeps this one's ticket choice.
        <EventDetailsView
          key={state.event.id}
          event={state.event}
          demo={false}
          now={now}
          onTicketsReleased={refresh}
          // The server's rows are for the event it rendered: never for another one the browser's read found.
          related={initial && state.event.id === initial.event.eventId ? initial.related : undefined}
        />
      )}
    </div>
  );
}
