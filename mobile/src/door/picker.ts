import { isUuid } from "~/api/ids";
import {
  eventZone,
  formatEventDateKey,
  formatEventDateTimeRange,
  zoneSuffix,
  type AdminEventRecord,
  type OrganiserEventSummary,
  type StateCode,
} from "~/shared";

/**
 * Which events the door picker offers, and how it groups them (mobile/README.md, "The door picker"):
 * Sheltüh-ticketed events only (an external event has no Sheltüh tickets to check), from 12 hours before the
 * start until the end, grouped On now / Today / Later, with "today" in the event's own time zone.
 */
export interface DoorEvent {
  eventId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  /** The IANA zone its times are shown in (Melbourne when the API sent none). */
  timeZone: string;
  state?: StateCode;
  venueName: string;
  suburb: string;
  /** "organiser": the account's own event. "sheltuh": a platform-managed organiser's, for an admin. */
  runBy: "organiser" | "sheltuh";
}

/** The door opens this long before the start. */
export const DOOR_OPENS_BEFORE_MS = 12 * 60 * 60 * 1000;

export type DoorGroupKey = "on-now" | "today" | "later";

export const DOOR_GROUP_TITLES: Record<DoorGroupKey, string> = {
  "on-now": "On now",
  today: "Today",
  later: "Later",
};

const GROUP_ORDER: readonly DoorGroupKey[] = ["on-now", "today", "later"];

export interface DoorGroup {
  key: DoorGroupKey;
  title: string;
  data: DoorEvent[];
}

/** One of the organiser's own events, or null when it isn't Sheltüh-ticketed. */
export function fromOrganiserSummary(item: OrganiserEventSummary): DoorEvent | null {
  // An id that isn't a uuid never goes into a route or an API path.
  if (item.ticketingMode === "external" || !isUuid(item.eventId)) return null;
  return {
    eventId: item.eventId,
    title: item.title,
    startsAt: item.startsAt,
    endsAt: item.endsAt,
    timeZone: eventZone(item.timeZone),
    state: item.state,
    venueName: item.venueName,
    suburb: item.suburb,
    runBy: "organiser",
  };
}

/** A platform-managed organiser's event from the admin list, or null when it isn't Sheltüh-ticketed. */
export function fromAdminEvent(record: AdminEventRecord): DoorEvent | null {
  // A missing mode is "sheltuh" (lib/api/types.ts EventRecord.ticketingMode).
  if (record.ticketingMode === "external" || !isUuid(record.eventId)) return null;
  return {
    eventId: record.eventId,
    title: record.title,
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    timeZone: eventZone(record.timeZone),
    state: record.state,
    venueName: record.venueName,
    suburb: record.suburb,
    runBy: "sheltuh",
  };
}

/**
 * The account's own events and, for an admin, the platform-managed ones, each event once: an event in both
 * lists is the account's own (the API lets an admin who owns an organiser check it in as its owner).
 */
export function mergeDoorEvents(own: readonly DoorEvent[], platform: readonly DoorEvent[]): DoorEvent[] {
  const byId = new Map<string, DoorEvent>();
  for (const event of [...own, ...platform]) if (!byId.has(event.eventId)) byId.set(event.eventId, event);
  return [...byId.values()];
}

function instant(iso: string): number {
  return Date.parse(iso);
}

/** Whether the door is open for `event` at `now`: from 12 hours before its start until its end. */
export function isDoorOpen(event: DoorEvent, now: number): boolean {
  const start = instant(event.startsAt);
  const end = instant(event.endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false;
  return now >= start - DOOR_OPENS_BEFORE_MS && now < end;
}

/** On now (started), Today (starts later today, in its own zone), or Later (starts on a later day). */
export function doorGroupOf(event: DoorEvent, now: number): DoorGroupKey {
  if (now >= instant(event.startsAt)) return "on-now";
  const today = formatEventDateKey(new Date(now).toISOString(), event.timeZone);
  return formatEventDateKey(event.startsAt, event.timeZone) === today ? "today" : "later";
}

/** The open events in their groups, soonest first in each; empty groups are left out. */
export function groupDoorEvents(events: readonly DoorEvent[], now: number): DoorGroup[] {
  const open = events
    .filter((event) => isDoorOpen(event, now))
    .sort((a, b) => instant(a.startsAt) - instant(b.startsAt) || a.title.localeCompare(b.title));
  return GROUP_ORDER.map((key) => ({
    key,
    title: DOOR_GROUP_TITLES[key],
    data: open.filter((event) => doorGroupOf(event, now) === key),
  })).filter((group) => group.data.length > 0);
}

/** "Sat 29 Nov, 7:00 pm – 11:00 pm", naming the zone when its clock isn't Melbourne's ("… Perth time"). */
export function doorWhen(event: DoorEvent): string {
  return `${formatEventDateTimeRange(event.startsAt, event.endsAt, event.timeZone)}${zoneSuffix(event.timeZone, event.state, event.startsAt)}`;
}

/** "The Corner Hotel, Richmond", or whichever of the two it has. */
export function doorWhere(event: DoorEvent): string {
  return [event.venueName, event.suburb].filter((part) => part.trim().length > 0).join(", ");
}

/**
 * Whether a list sorted soonest first may have more open events after an item starting at `startsAt`: once an
 * item starts past the door's window, every later one does too.
 */
export function mayHaveMoreOpen(lastStartsAt: string | undefined, now: number): boolean {
  if (lastStartsAt === undefined) return false;
  const start = instant(lastStartsAt);
  return Number.isFinite(start) && start - DOOR_OPENS_BEFORE_MS <= now;
}
