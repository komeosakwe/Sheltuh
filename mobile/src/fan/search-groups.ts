import { cardWhenParts, EVENT_CATEGORIES, type EventCategory, type SheltuhEvent } from "~/shared";
import { matchingRecent } from "./recent-searches";

/**
 * What G1 suggests for the words typed (docs/design/app-fan-b1.md §6.5), in this order, each group only when it has
 * something: Recent (the phone's own, matching), Scenes (the categories whose name has the words), Hosts (from the
 * answer's events, whose name has the words; there's no host search, API gap 4) and Events (the answer's first
 * MAX_EVENT_SUGGESTIONS).
 */

export const MAX_EVENT_SUGGESTIONS = 5;
export const MAX_HOST_SUGGESTIONS = 3;
export const MAX_RECENT_SUGGESTIONS = 3;

export interface HostSuggestion {
  id: string;
  name: string;
  /** The logo thumbnail's path (the API client's assetUrl makes it absolute), when there is one. */
  logoPath: string | undefined;
}

export interface SuggestionGroups {
  recent: string[];
  scenes: { value: EventCategory; label: string }[];
  hosts: HostSuggestion[];
  events: SheltuhEvent[];
}

const has = (text: string, words: string) => text.toLocaleLowerCase().includes(words);

export function suggestionGroups(term: string, events: readonly SheltuhEvent[], recent: readonly string[]): SuggestionGroups {
  const words = term.trim().toLocaleLowerCase();
  const hosts = new Map<string, HostSuggestion>();
  for (const event of events) {
    const name = event.organiserName.trim();
    if (!event.organiserId || !name || hosts.has(event.organiserId) || !has(name, words)) continue;
    hosts.set(event.organiserId, { id: event.organiserId, name, logoPath: event.organiserLogoThumbUrl });
  }
  return {
    recent: matchingRecent(recent, words).slice(0, MAX_RECENT_SUGGESTIONS),
    // By its label or its value's words, so "live" still finds Music (live-music) and "pop up" Pop Ups.
    scenes: EVENT_CATEGORIES.filter((category) => has(category.label, words) || has(category.value.replace(/-/g, " "), words)),
    hosts: [...hosts.values()].slice(0, MAX_HOST_SUGGESTIONS),
    events: events.slice(0, MAX_EVENT_SUGGESTIONS),
  };
}

/** An event suggestion's second line: "Sat 14 Nov · Coburg North" (or "Now on · until 9pm · Coburg North"). */
export function eventSuggestionLine(event: SheltuhEvent, now: Date): string {
  return [cardWhenParts(event, now)[0], event.suburb.trim()].filter(Boolean).join(" · ");
}
