/**
 * The organiser's "Show Who's Going" setting (docs/architecture.md, "Who's
 * Going", "The organiser's setting";
 * supabase/migrations/20261219000200_event_whos_going_setting.sql): an
 * organiser turns their own event's Who's Going off, or on again unless an
 * admin switched it off. Everything is rechecked, under locks, in
 * private.set_event_whos_going.
 */
import type { WhosGoingSetting } from "@/lib/api/types";
import { requireCaller } from "../auth";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { fail } from "../validation";
import { requireApprovedOrganiser } from "./organiser-guard";

/** Per organiser account (take_rate_limit bucket 'whos_going_settings'). */
export const WHOS_GOING_LIMIT = { limit: 30, window: "1 hour" } as const;
/** Per event (take_event_rate_limit bucket 'whos_going_settings'): each change adds an entry to the event's log. */
export const EVENT_WHOS_GOING_LIMIT = { limit: 10, window: "24 hours" } as const;

const NOT_FOUND = "Event not found.";
export const WHOS_GOING_LOCKED = "Sheltüh turned this off for this event. Contact support.";
export const WHOS_GOING_EXTERNAL = "Tickets for this event are sold on another site, so it has no Who's Going.";
const RATE_LIMITED = "Too many changes. Try again later.";

/**
 * PUT /api/events/[eventId]/whos-going — body exactly `{ "shown": boolean }`.
 * 200 WhosGoingSetting (also when nothing changed); 400 fieldErrors.shown; 401;
 * 403 not an approved organiser; 404 not theirs; 409 `code: "external"` (tickets
 * sold elsewhere) or `code: "whos_going_locked"` (an admin switched it off:
 * turning it on is refused); 429 past 30 changes an hour per account or 10 a
 * day per event. A change moves the event's `updatedAt` (returned) and is
 * logged `edited` with `changes.whosGoing`.
 */
export const setWhosGoing: Handler<{ eventId: string }> = async (req, { eventId }, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  const body = await readJson(req);
  const extra = Object.keys(body).filter((key) => key !== "shown");
  if (typeof body.shown !== "boolean" || extra.length > 0) {
    fail({ shown: extra.length > 0 ? "Send only `shown`." : "Must be true or false." });
  }
  const shown = body.shown as boolean;
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);

  const [row] = await deps.db.query<{ result: string; shown: boolean; locked: boolean; updated_at: Date | string }>(
    `select result, shown, locked, updated_at
       from private.set_event_whos_going($1, $2, $3, $4, $5, $6::interval, $7, $8::interval)`,
    [
      eventId,
      organiser.organiserId,
      caller.userId,
      shown,
      WHOS_GOING_LIMIT.limit,
      WHOS_GOING_LIMIT.window,
      EVENT_WHOS_GOING_LIMIT.limit,
      EVENT_WHOS_GOING_LIMIT.window,
    ],
  );

  switch (row.result) {
    case "updated":
    case "unchanged":
      return okPrivate({
        eventId,
        shown: row.shown,
        locked: row.locked,
        updatedAt: new Date(row.updated_at).toISOString(),
      } satisfies WhosGoingSetting);
    case "not_found":
      throw new HttpError(404, NOT_FOUND);
    case "not_approved":
      throw new HttpError(403, "Your organiser application must be approved before you can change this.");
    case "external":
      throw new HttpError(409, WHOS_GOING_EXTERNAL, undefined, { code: "external" });
    case "locked":
      throw new HttpError(409, WHOS_GOING_LOCKED, { shown: WHOS_GOING_LOCKED }, { code: "whos_going_locked" });
    case "rate_limited":
      // One answer for the account's hourly and the event's 24-hour limit: the longer.
      throw tooManyRequests(RATE_LIMITED, Math.max(windowSeconds(WHOS_GOING_LIMIT.window), windowSeconds(EVENT_WHOS_GOING_LIMIT.window)));
  }
  throw new Error("set_event_whos_going returned an unknown result.");
};
