"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { StateCode } from "@/lib/time-zones";
import type { SheltuhEvent } from "@/lib/types";

/** Events a page has already loaded (upcoming, in its order), with the time they were loaded at and the saved state. */
export type SuggestedEvents = { events: readonly SheltuhEvent[]; now: Date; preferredState?: StateCode | null };

/**
 * The events the header's search suggests under its empty field (components/SearchBar.tsx `suggestedEvents`). The
 * header lives in the layout, outside the page that loads them, so the page offers them here (the home:
 * components/home/HomeSearchSuggestions.tsx) and the header reads them; nothing more is fetched. Undefined on any
 * other page (the search then suggests the categories only).
 */
let current: SuggestedEvents | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function set(next: SuggestedEvents | undefined) {
  current = next;
  for (const listener of listeners) listener();
}

const getSnapshot = () => current;
const getServerSnapshot = () => undefined;

/** The suggested events on offer now (undefined for none, and in the server render). */
export function useSuggestedEvents(): SuggestedEvents | undefined {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** Offers `events` while the calling component is mounted (and while it's defined); withdrawn after. */
export function useOfferSuggestedEvents(events: SuggestedEvents | undefined) {
  useEffect(() => {
    set(events);
    return () => set(undefined);
  }, [events]);
}
