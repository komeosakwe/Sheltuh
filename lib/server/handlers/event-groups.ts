/**
 * Dates of the same event, the write side (docs/architecture.md, "Dates of
 * the same event"; supabase/migrations/20261222000000_event_groups.sql):
 * GET and PUT /api/events/{id}/group for the event's organiser, and
 * /api/admin/events/{id}/group for an admin (any organiser's event; its other
 * dates must still be that organiser's). The public side is
 * lib/server/event-groups.ts. Both answer EventGroupOptions, private.
 */
import { MAX_GROUP_DATES, type EventGroupOption, type EventGroupOptions } from "@/lib/api/event-groups";
import { stripDirectionControls } from "@/lib/text-direction";
import { requireAdmin, requireCaller } from "../auth";
import type { Db } from "../db";
import { eventGroupsMissing } from "../event-groups";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { fail } from "../validation";
import { requireApprovedOrganiser } from "./organiser-guard";

/** Per organiser account (take_rate_limit bucket 'event_groups'); admins have none. */
export const EVENT_GROUP_LIMIT = { limit: 30, window: "1 hour" } as const;
/** Most options answered. Selected ones come first in the cut, so none is ever missing. */
export const MAX_GROUP_OPTIONS = 200;

const NOT_FOUND = "Event not found.";
export const GROUPS_UNAVAILABLE = "Grouping dates isn't available yet. Try again later.";
export const GROUP_IDS_INVALID = "Send the other dates as a list of event ids.";
export const GROUP_TOO_MANY = `An event can have up to ${MAX_GROUP_DATES} other dates.`;
/** One message for another organiser's event and one that doesn't exist, so neither is revealed. */
export const GROUP_NOT_YOURS = "Choose from the same organiser's events. One of these can't be used.";

/** Runs `work`; a 503 when it fails because the migration isn't applied yet. */
async function orUnavailable<T>(db: Db, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (await eventGroupsMissing(db, err)) throw new HttpError(503, GROUPS_UNAVAILABLE);
    throw err;
  }
}

/** 404 unless the event exists and, for an organiser, is theirs. `organiserId` null: an admin. */
async function requireGroupableEvent(db: Db, eventId: string, organiserId: string | null): Promise<void> {
  const rows = isUuid(eventId)
    ? await db.query(`select 1 from public.events where id = $1 and ($2::uuid is null or organiser_id = $2::uuid)`, [
        eventId,
        organiserId,
      ])
    : [];
  if (rows.length === 0) throw new HttpError(404, NOT_FOUND);
}

/**
 * The same organiser's other events (events_organiser_created_idx): not ended,
 * already selected, or in a group with one that hasn't ended. The caller has
 * been checked against the event.
 */
async function groupOptions(db: Db, eventId: string): Promise<EventGroupOptions> {
  const rows = await db.query<{
    id: string;
    title: string;
    starts_at: Date | string;
    time_zone: EventGroupOption["timeZone"];
    venue_name: string;
    suburb: string;
    state: EventGroupOption["state"];
    status: EventGroupOption["status"];
    same_title: boolean;
    selected: boolean;
    other_group: string[];
  }>(
    `select x.* from (
       select e.id, e.title, e.starts_at, e.time_zone, e.venue_name, e.suburb, e.state, e.status::text as status,
              lower(btrim(e.title)) = lower(btrim(me.title)) as same_title,
              g.group_id is not null as selected,
              array(select o.event_id::text
                      from private.event_groups og
                      join private.event_groups o on o.group_id = og.group_id and o.event_id <> og.event_id
                      join public.events oe on oe.id = o.event_id and oe.organiser_id = e.organiser_id
                     where og.event_id = e.id and og.group_id is distinct from mg.group_id and o.event_id <> me.id
                     order by o.event_id) as other_group
         from public.events me
         join public.events e on e.organiser_id = me.organiser_id and e.id <> me.id
         left join private.event_groups mg on mg.event_id = me.id
         left join private.event_groups g on g.event_id = e.id and g.group_id = mg.group_id
        where me.id = $1 and (e.ends_at > now() or g.group_id is not null
               or exists (select 1
                            from private.event_groups og
                            join private.event_groups o on o.group_id = og.group_id
                            join public.events oe on oe.id = o.event_id and oe.organiser_id = e.organiser_id
                           where og.event_id = e.id and oe.ends_at > now()))
        order by selected desc, same_title desc, e.starts_at, e.id
        limit $2
     ) x
     order by x.same_title desc, x.starts_at, x.id`,
    [eventId, MAX_GROUP_OPTIONS],
  );
  return {
    eventId,
    options: rows.map((row) => ({
      eventId: row.id,
      title: stripDirectionControls(row.title),
      startsAt: new Date(row.starts_at).toISOString(),
      timeZone: row.time_zone,
      venueName: stripDirectionControls(row.venue_name),
      suburb: stripDirectionControls(row.suburb),
      state: row.state,
      status: row.status,
      sameTitle: row.same_title,
      selected: row.selected,
      otherGroup: row.other_group,
    })),
  };
}

/** The body's `eventIds`, each once, without the event itself. 400 fieldErrors.eventIds. */
function parseEventIds(body: Record<string, unknown>, eventId: string): string[] {
  const raw = body.eventIds;
  if (!Array.isArray(raw) || raw.some((id) => typeof id !== "string")) fail({ eventIds: GROUP_IDS_INVALID });
  const ids = new Set((raw as string[]).map((id) => id.toLowerCase()));
  ids.delete(eventId.toLowerCase());
  if (ids.size > MAX_GROUP_DATES) fail({ eventIds: GROUP_TOO_MANY });
  // Not an id at all: no such event, so the same answer.
  if ([...ids].some((id) => !isUuid(id))) fail({ eventIds: GROUP_NOT_YOURS });
  return [...ids];
}

/** Makes `eventIds` the whole set of the event's other dates. `organiserId` null: an admin, already checked. */
async function saveGroup(db: Db, eventId: string, actorId: string, organiserId: string | null, eventIds: string[]): Promise<void> {
  const [row] = await db.query<{ result: string }>(
    `select private.set_event_group($1, $2, $3::uuid, $4::uuid[], $5, $6, $7::interval) as result`,
    [eventId, actorId, organiserId, eventIds, MAX_GROUP_DATES, EVENT_GROUP_LIMIT.limit, EVENT_GROUP_LIMIT.window],
  );
  switch (row.result) {
    case "updated":
    case "unchanged":
      return;
    case "not_found":
      throw new HttpError(404, NOT_FOUND);
    case "not_approved":
      throw new HttpError(403, "Your organiser application must be approved before you can change this.");
    case "too_many":
      return fail({ eventIds: GROUP_TOO_MANY });
    case "invalid_events":
      return fail({ eventIds: GROUP_NOT_YOURS });
    case "rate_limited":
      throw tooManyRequests("Too many changes. Try again later.", windowSeconds(EVENT_GROUP_LIMIT.window));
  }
  throw new Error("set_event_group returned an unknown result.");
}

/** GET /api/events/[eventId]/group — the event's organiser. 401; 403 not an approved organiser; 404 not theirs; 503 before the migration. */
export const getEventGroup: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  await requireGroupableEvent(deps.db, eventId, organiser.organiserId);
  return okPrivate(await orUnavailable(deps.db, () => groupOptions(deps.db, eventId)));
};

/**
 * PUT /api/events/[eventId]/group {eventIds} — the event's organiser. The ids
 * are the whole set of its other dates (at most MAX_GROUP_DATES); [] ungroups
 * them all. Idempotent. As GET, and 400 fieldErrors.eventIds; 429 past 30
 * changes an hour (a save that changes nothing costs nothing).
 */
export const setEventGroup: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  await requireGroupableEvent(deps.db, eventId, organiser.organiserId);
  const eventIds = parseEventIds(await readJson(req), eventId);
  return okPrivate(
    await orUnavailable(deps.db, async () => {
      await saveGroup(deps.db, eventId, caller.userId, organiser.organiserId, eventIds);
      return groupOptions(deps.db, eventId);
    }),
  );
};

/** GET /api/admin/events/[eventId]/group — admin, any event. 404 for an unknown one; 503 before the migration. */
export const adminGetEventGroup: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  await requireAdmin(req, deps.verifyAccessToken);
  await requireGroupableEvent(deps.db, eventId, null);
  return okPrivate(await orUnavailable(deps.db, () => groupOptions(deps.db, eventId)));
};

/** PUT /api/admin/events/[eventId]/group {eventIds} — admin, any event; the ids must be its organiser's. No rate limit. */
export const adminSetEventGroup: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const admin = await requireAdmin(req, deps.verifyAccessToken);
  await requireGroupableEvent(deps.db, eventId, null);
  const eventIds = parseEventIds(await readJson(req), eventId);
  return okPrivate(
    await orUnavailable(deps.db, async () => {
      await saveGroup(deps.db, eventId, admin.userId, null, eventIds);
      return groupOptions(deps.db, eventId);
    }),
  );
};
