import { stripDirectionControls } from "@/lib/text-direction";
import { PLATFORM_TIME_ZONE, type AustralianTimeZone, type StateCode } from "@/lib/time-zones";
import type { EventGroup, EventGroupDate } from "@/lib/types";
import { PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "./db";
import type { PublicEvent } from "./types";

/**
 * Dates of the same event (docs/architecture.md, "Dates of the same event";
 * supabase/migrations/20261222000000_event_groups.sql): adds `group` to public
 * events a handler has already read. Only the other dates that are published
 * and haven't ended count, so a draft is never revealed, not even as a number,
 * and an event with none keeps its payload unchanged.
 *
 * The migration may be applied after the app deploys: without the table
 * nothing is grouped and every read answers as before (the same approach as
 * payout-schema.ts).
 */

/** Logged once per process while the database lacks the migration. */
let warned = false;

/**
 * True when `err` is an undefined table / function error AND the catalogue
 * confirms the migration isn't applied; any other error must still be thrown.
 */
export async function eventGroupsMissing(db: Db, err: unknown): Promise<boolean> {
  const code = pgErrorCode(err);
  if (code !== PG_UNDEFINED_TABLE && code !== PG_UNDEFINED_FUNCTION) return false;
  try {
    const [row] = await db.query<{ missing: boolean }>(
      `select (to_regclass('private.event_groups') is null
               or to_regprocedure('private.set_event_group(uuid,uuid,uuid,uuid[],integer,integer,interval)') is null) as missing`,
    );
    if (row?.missing !== true) return false;
  } catch {
    return false;
  }
  if (!warned) {
    warned = true;
    console.warn("Event groups: migration 20261222000000_event_groups.sql isn't applied; no events are grouped until it is.");
  }
  return true;
}

/** Test hook: forget that the warning was logged. */
export function resetEventGroupsWarning(): void {
  warned = false;
}

/** `g` is an event's row; `d` its group's other dates the public may see (the same organiser's, always). */
const OTHER_DATES = `
  from private.event_groups g
  join public.events e on e.id = g.event_id
  join private.event_groups dg on dg.group_id = g.group_id and dg.event_id <> g.event_id
  join public.events d on d.id = dg.event_id and d.organiser_id = e.organiser_id
                      and d.status = 'published' and d.ends_at > now()`;

/** Rows of a group read, or none while the migration is missing. */
async function groupRows<T>(db: Db, sql: string, params: unknown[]): Promise<T[]> {
  try {
    return await db.query<T>(sql, params);
  } catch (err) {
    if (await eventGroupsMissing(db, err)) return [];
    throw err;
  }
}

/** A list's events with `group` ({id, moreDates}) on those that have other dates. One query for the page, none for an empty one. */
export async function withEventGroups(db: Db, events: PublicEvent[]): Promise<PublicEvent[]> {
  if (events.length === 0) return events;
  const rows = await groupRows<{ event_id: string; group_id: string; more: number }>(
    db,
    `select g.event_id, g.group_id, count(*)::int as more ${OTHER_DATES}
      where g.event_id = any($1::uuid[])
      group by g.event_id, g.group_id`,
    [events.map((event) => event.eventId)],
  );
  if (rows.length === 0) return events;
  const groups = new Map(rows.map((row): [string, EventGroup] => [row.event_id, { id: row.group_id, moreDates: row.more }]));
  return events.map((event) => {
    const group = groups.get(event.eventId);
    return group ? { ...event, group } : event;
  });
}

interface DateRow {
  group_id: string;
  id: string;
  slug: string;
  title: string;
  starts_at: Date | string;
  ends_at: Date | string;
  time_zone: AustralianTimeZone;
  state: StateCode;
  venue_name: string;
  suburb: string;
  sold_out: boolean;
}

/**
 * The single event with `group` and its `dates`: this date (whatever the time:
 * its own page is open) and the others, soonest first.
 * `sold_out` is toPublicEvent's rule: every Sheltüh ticket type sold out, never
 * for an external event or one with no ticket types.
 */
export async function withEventGroupDates(db: Db, event: PublicEvent): Promise<PublicEvent> {
  const rows = await groupRows<DateRow>(
    db,
    `select g.group_id, d.id, d.slug, d.title, d.starts_at, d.ends_at, d.time_zone, d.state, d.venue_name, d.suburb,
            d.ticketing_mode <> 'external'
              and exists (select 1 from public.ticket_types t where t.event_id = d.id)
              and not exists (select 1 from public.ticket_types t
                               where t.event_id = d.id and t.quantity_sold < t.quantity_available) as sold_out
     ${OTHER_DATES}
      where g.event_id = $1`,
    [event.eventId],
  );
  if (rows.length === 0) return event;
  const dates: EventGroupDate[] = rows.map((row) => ({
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
  dates.push({
    eventId: event.eventId,
    slug: event.slug,
    title: event.title,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    timeZone: event.timeZone ?? PLATFORM_TIME_ZONE,
    state: event.state ?? "VIC",
    venueName: event.venueName,
    suburb: event.suburb,
    soldOut: event.soldOut === true,
  });
  dates.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt) || (a.eventId < b.eventId ? -1 : 1));
  return { ...event, group: { id: rows[0].group_id, moreDates: rows.length, dates } };
}
