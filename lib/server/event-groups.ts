import { createHash } from "node:crypto";
import { autoGroups, sharedTitle, type GroupableEvent } from "@/lib/auto-event-groups";
import { RECENT_EVENT_DAYS } from "@/lib/recent-events";
import { stripDirectionControls } from "@/lib/text-direction";
import type { AustralianTimeZone, StateCode } from "@/lib/time-zones";
import type { EventGroup, EventGroupDate } from "@/lib/types";
import type { Db } from "./db";
import type { PublicEvent } from "./types";

/**
 * Dates of the same event (docs/architecture.md, "Dates of the same event"):
 * adds `group` to public events a handler has already read. Nothing is stored
 * and nobody links anything: the same organiser's published events are matched
 * by title (lib/auto-event-groups.ts), so a new date joins as soon as it's
 * published. Only the other dates that are published and haven't ended count,
 * so a draft is never revealed, not even as a number. In lists an event whose
 * other published dates all ended in the last RECENT_EVENT_DAYS also gets
 * `group` (with `moreDates` 0), so a list that shows ended events too has one
 * card for them. Any other event keeps its payload unchanged.
 *
 * Always worked out from all of the organiser's dates, never from the page
 * being answered, so an event has the same group on every page and list.
 */

interface CandidateRow {
  id: string;
  organiser_id: string;
  title: string;
  suburb: string;
  state: StateCode;
  /** Hasn't ended, by the database's clock. */
  upcoming: boolean;
}

interface Candidate extends GroupableEvent {
  id: string;
  upcoming: boolean;
}

const candidate = (row: CandidateRow): Candidate => ({
  id: row.id,
  organiserId: row.organiser_id,
  title: row.title,
  suburb: row.suburb,
  state: row.state,
  upcoming: row.upcoming,
});

/** The same for every date of the group, in every answer. "auto-" so it can never be a stored group's uuid. */
function groupId(organiserId: string, key: string): string {
  return `auto-${createHash("sha256").update(`${organiserId}\n${key}`).digest("hex").slice(0, 32)}`;
}

/**
 * How many cities the dates are in, only when each is in a different state: then it's certain without placing every
 * suburb. Two dates in one state may or may not share a city, so nothing is said.
 */
function citiesOf(dates: readonly Candidate[]): number | undefined {
  return dates.length > 1 && new Set(dates.map((date) => date.state)).size === dates.length ? dates.length : undefined;
}

function groupOf(event: Candidate, key: string, members: readonly Candidate[]): EventGroup {
  const upcoming = members.filter((date) => date.upcoming);
  const title = sharedTitle(members);
  const cities = event.upcoming ? citiesOf(upcoming) : undefined;
  return {
    id: groupId(event.organiserId, key),
    moreDates: upcoming.filter((date) => date.id !== event.id).length,
    ...(title === undefined ? {} : { title: stripDirectionControls(title) }),
    ...(cities === undefined ? {} : { cities }),
  };
}

/**
 * A list's events with `group` (no `dates`) on those with other dates to come, or that ended recently. `moreDates` counts only dates to come. One query for the page, none for an empty one.
 */
export async function withEventGroups(db: Db, events: PublicEvent[]): Promise<PublicEvent[]> {
  if (events.length === 0) return events;
  const rows = await db.query<CandidateRow>(
    `select e.id, e.organiser_id, e.title, e.suburb, e.state, e.ends_at > now() as upcoming
       from public.events e
      where e.organiser_id = any($1::uuid[]) and e.status = 'published'
        and e.ends_at > now() - make_interval(days => $2::int)
      order by e.starts_at, e.id`,
    [[...new Set(events.map((event) => event.organiserId))], RECENT_EVENT_DAYS],
  );
  const groups = new Map<string, EventGroup>();
  for (const { key, members } of autoGroups(rows.map(candidate))) {
    for (const event of members) groups.set(event.id, groupOf(event, key, members));
  }
  if (groups.size === 0) return events;
  return events.map((event) => {
    const group = groups.get(event.eventId);
    return group ? { ...event, group } : event;
  });
}

interface DateRow extends CandidateRow {
  slug: string;
  starts_at: Date | string;
  ends_at: Date | string;
  time_zone: AustralianTimeZone;
  venue_name: string;
  sold_out: boolean;
}

/**
 * The single event with `group` and its `dates`: this date (whatever the time:
 * its own page is open) and the others, soonest first.
 * `sold_out` is toPublicEvent's rule: every Sheltüh ticket type sold out, never
 * for an external event or one with no ticket types.
 */
export async function withEventGroupDates(db: Db, event: PublicEvent): Promise<PublicEvent> {
  const rows = await db.query<DateRow>(
    `select d.id, d.organiser_id, d.slug, d.title, d.starts_at, d.ends_at, d.time_zone, d.state, d.venue_name, d.suburb,
            d.ends_at > now() as upcoming,
            d.ticketing_mode <> 'external'
              and exists (select 1 from public.ticket_types t where t.event_id = d.id)
              and not exists (select 1 from public.ticket_types t
                               where t.event_id = d.id and t.quantity_sold < t.quantity_available) as sold_out
       from public.events d
      where d.organiser_id = $1 and d.status = 'published'
        and (d.ends_at > now() - make_interval(days => $3::int) or d.id = $2)
      order by d.starts_at, d.id`,
    [event.organiserId, event.eventId, RECENT_EVENT_DAYS],
  );
  const found = autoGroups(rows.map(candidate)).find(({ members }) => members.some((date) => date.id === event.eventId));
  const self = found?.members.find((date) => date.id === event.eventId);
  if (!found || !self) return event;
  const group = groupOf(self, found.key, found.members);
  if (group.moreDates === 0) return event;
  // Matched with the recently ended ones too, so the id is the lists' own; only the dates to come (and this one) show.
  const inGroup = new Set(found.members.filter((date) => date.upcoming || date.id === event.eventId).map((date) => date.id));
  const dates: EventGroupDate[] = rows
    .filter((row) => inGroup.has(row.id))
    .map((row) => ({
      eventId: row.id,
      slug: row.slug,
      title: stripDirectionControls(row.title),
      startsAt: new Date(row.starts_at).toISOString(),
      endsAt: new Date(row.ends_at).toISOString(),
      timeZone: row.time_zone,
      state: row.state,
      venueName: stripDirectionControls(row.venue_name),
      suburb: stripDirectionControls(row.suburb),
      soldOut: row.sold_out,
    }));
  return { ...event, group: { ...group, dates } };
}
