"use client";

import { useMemo } from "react";
import { useOfferSuggestedEvents } from "@/lib/suggested-events";
import { useOptionalHomeEvents } from "./HomeEventsProvider";

/**
 * Offers the home's loaded events (upcoming, soonest first, the saved suburb's state first) to the header's search
 * (lib/suggested-events.ts), so its empty field suggests a few of them under the categories, as the home's own search
 * bar did before the 1203 frames moved the search into the header. Until they've loaded, or if they fail, the
 * search suggests the categories only. Renders nothing.
 */
export default function HomeSearchSuggestions() {
  const home = useOptionalHomeEvents();
  const state = home?.state;
  const suggested = useMemo(() => (state?.status === "ready" ? { events: state.events, now: state.now, preferredState: state.preferredState } : undefined), [state]);
  useOfferSuggestedEvents(suggested);
  return null;
}
