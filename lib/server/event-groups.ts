import { createHash } from "node:crypto";
import { autoGroups, sharedTitle, type AutoGroup, type GroupableEvent } from "@/lib/auto-event-groups";
import { RECENT_EVENT_DAYS } from "@/lib/recent-events";
import { stripDirectionControls } from "@/lib/text-direction";
import type { AustralianTimeZone } from "@/lib/time-zones";
import type { EventGroup, EventGroupDate } from "@/lib/types";
import type { QueryOptions } from "./db";
import type { Deps } from "./deps";
import { reportServerError, summariseRequest } from "./monitoring";
import { errorMessageForLog } from "./route";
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
 *
 * Grouping is an extra: when its query fails or takes longer than
 * EVENT_GROUPS_TIMEOUT_MS, the events are answered without `group` (each date
 * its own card, as before grouping) and the error is logged and reported.
 */

/** How long the extra query may hold up an answer that is otherwise ready. */
export const EVENT_GROUPS_TIMEOUT_MS = 2_000;

type GroupDeps = Pick<Deps, "db" | "defer">;

/** `group()`'s answer, or `ungrouped` when it fails or its queries (which get the signal) take too long: reported, never thrown. */
async function orUngrouped<T>(
  ungrouped: T,
  req: Request,
  deps: GroupDeps,
  group: (options: QueryOptions) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Grouping an event's dates took over ${EVENT_GROUPS_TIMEOUT_MS} ms`));
      controller.abort();
    }, EVENT_GROUPS_TIMEOUT_MS);
  });
  try {
    // After the time limit the cancelled query rejects too: race() has handled it, so it's no unhandled rejection.
    return await Promise.race([group({ signal: controller.signal }), tooLong]);
  } catch (err) {
    console.error("Events answered without their other dates:", errorMessageForLog(err));
    // 200: the visitor still gets the events.
    await reportServerError(err, summariseRequest(req), 200, deps.defer);
    return ungrouped;
  } finally {
    clearTimeout(timer);
  }
}

interface Candidate extends GroupableEvent {
  id: string;
  /** Hasn't ended, by the database's clock. */
  upcoming: boolean;
}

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

/** What one of the group's dates says about it. The group's own facts are worked out once, here, however many ask. */
function groupTeller({ key, members }: AutoGroup<Candidate>): (event: Candidate) => EventGroup {
  const id = groupId(members[0].organiserId, key);
  const upcoming = members.filter((date) => date.upcoming);
  const title = sharedTitle(members);
  const cities = citiesOf(upcoming);
  return (event) => {
    const moreDates = upcoming.length - (event.upcoming ? 1 : 0);
    return {
      id,
      moreDates,
      // With no other date to come the card is this one date's, so it keeps its own full title.
      ...(title === undefined || moreDates === 0 ? {} : { title: stripDirectionControls(title) }),
      ...(cities === undefined || !event.upcoming ? {} : { cities }),
    };
  };
}

/**
 * A list's events with `group` (no `dates`) on those with other dates to come, or that ended recently. `moreDates`
 * counts only dates to come. One query for the page, none for an empty one.
 */
export async function withEventGroups(events: PublicEvent[], req: Request, deps: GroupDeps): Promise<PublicEvent[]> {
  if (events.length === 0) return events;
  return orUngrouped(events, req, deps, async (options) => {
    const candidates = await deps.db.query<Candidate>(
      `select e.id, e.organiser_id as "organiserId", e.title, e.suburb, e.state, e.ends_at > now() as upcoming
         from public.events e
        where e.organiser_id = any($1::uuid[]) and e.status = 'published'
          and e.ends_at > now() - make_interval(days => $2::int)
        order by e.starts_at, e.id`,
      [[...new Set(events.map((event) => event.organiserId))], RECENT_EVENT_DAYS],
      options,
    );
    const onPage = new Set(events.map((event) => event.eventId));
    const groups = new Map<string, EventGroup>();
    for (const found of autoGroups(candidates)) {
      const asked = found.members.filter((date) => onPage.has(date.id));
      if (asked.length === 0) continue;
      const tell = groupTeller(found);
      for (const date of asked) groups.set(date.id, tell(date));
    }
    return events.map((event) => {
      const group = groups.get(event.eventId);
      return group ? { ...event, group } : event;
    });
  });
}

interface DateRow extends Candidate {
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
export async function withEventGroupDates(event: PublicEvent, req: Request, deps: GroupDeps): Promise<PublicEvent> {
  return orUngrouped(event, req, deps, async (options) => {
    const rows = await deps.db.query<DateRow>(
      `select d.id, d.organiser_id as "organiserId", d.slug, d.title, d.starts_at, d.ends_at, d.time_zone, d.state,
              d.venue_name, d.suburb, d.ends_at > now() as upcoming,
              d.ticketing_mode <> 'external'
                and exists (select 1 from public.ticket_types t where t.event_id = d.id)
                and not exists (select 1 from public.ticket_types t
                                 where t.event_id = d.id and t.quantity_sold < t.quantity_available) as sold_out
         from public.events d
        where d.organiser_id = $1 and d.status = 'published'
          and (d.ends_at > now() - make_interval(days => $3::int) or d.id = $2)
        order by d.starts_at, d.id`,
      [event.organiserId, event.eventId, RECENT_EVENT_DAYS],
      options,
    );
    const isThis = (date: Candidate) => date.id === event.eventId;
    const found = autoGroups(rows).find(({ members }) => members.some(isThis));
    const self = found?.members.find(isThis);
    if (!found || !self) return event;
    const group = groupTeller(found)(self);
    if (group.moreDates === 0) return event;
    // Matched with the recently ended ones too, so the id is the lists' own; only the dates to come (and this one)
    // show. Members keep the query's order.
    const dates: EventGroupDate[] = found.members
      .filter((date) => date.upcoming || isThis(date))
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
  });
}
