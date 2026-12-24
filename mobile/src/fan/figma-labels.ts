import { cardDateLabel, eventZone, formatEventDateKey, formatEventTime, type SheltuhEvent } from "~/shared";

/**
 * App v8's mono meta lines, from the web's shared date helpers: the app never works out a time zone itself.
 */

/** "5 pm", "7:30 pm": the web's event time without ":00". */
function shortTime(iso: string, zone: string): string {
  return formatEventTime(iso, zone).replace(/:00(?=\s*[ap]m$)/, "");
}

/**
 * The start-to-end times as App v8 writes them: "5–9 pm", "11 am–4 pm", "8–11 pm"; the start alone ("5 pm") when the
 * event ends on another day or has no end.
 */
export function timeRange(event: Pick<SheltuhEvent, "startsAt" | "endsAt" | "timeZone">): string {
  const zone = eventZone(event.timeZone);
  const start = shortTime(event.startsAt, zone);
  if (!event.endsAt || formatEventDateKey(event.endsAt, zone) !== formatEventDateKey(event.startsAt, zone)) return start;
  const end = shortTime(event.endsAt, zone);
  const startHalf = start.slice(-2);
  return end.endsWith(startHalf) ? `${start.slice(0, -2).trim()}–${end}` : `${start}–${end}`;
}

/**
 * When an event is, for a card's mono line: "Sat 14 Nov · 5–9 pm" (with the zone's city where it isn't Melbourne's
 * clock), or "Now on · until 9 pm" while it's under way.
 */
export function whenLine(event: SheltuhEvent, now: Date): string {
  const label = cardDateLabel(event, now);
  if ("running" in label) return label.running;
  return [label.date, [timeRange(event), label.zone].filter(Boolean).join(" ")].filter(Boolean).join(" · ");
}

/** A feed post's meta line: "Sat 14 Nov · 5–9 pm · Interconnect Studio". */
export function feedMetaLine(event: SheltuhEvent, now: Date): string {
  return [whenLine(event, now), event.venueName.trim()].filter(Boolean).join(" · ");
}

/** An event tile's meta line (App v8 `Event tile`): "Sat 14 Nov · Brunswick". */
export function tileMetaLine(event: SheltuhEvent, now: Date): string {
  const label = cardDateLabel(event, now);
  const when = "running" in label ? label.running : label.date;
  return [when, event.suburb.trim()].filter(Boolean).join(" · ");
}
