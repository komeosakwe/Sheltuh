import { requireCaller, requireVerifiedCaller } from "../auth";
import type { Db } from "../db";
import { HttpError, okPrivate, tooManyRequests, windowSeconds } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import type { MyEventInterest } from "../types";
import { eventInterestReady } from "./going";

/**
 * A ticketless "I'm going" on a Sheltüh-ticketed event (docs/architecture/whos-going.md,
 * "Interested (going without a ticket)"): signed-in members with a verified
 * email tap it, and the public sees only how many, as GET
 * /events/{id}/going's `interestedCount` (handlers/going.ts, from
 * GOING_COUNT_THRESHOLD). No names, no profiles, never on the Who's Going
 * list. The external-going design (handlers/external-going.ts) for the other
 * kind of event; external events are `closed` here.
 */

const NOT_FOUND = "Event not found.";

/** Taps and undos allowed per member per window, as external-going's. A person taps a handful of events; this stops a script. */
export const INTEREST_RATE_LIMIT = { hits: 30, window: "1 hour" } as const;

interface StateRow {
  open: boolean;
  is_interested: boolean;
}

/**
 * The event's state for `userId`, or undefined when the event isn't published.
 * Closed for every event until the migration is applied (eventInterestReady).
 */
async function readState(db: Db, eventId: string, userId: string): Promise<StateRow | undefined> {
  if (!(await eventInterestReady(db))) {
    const [published] = await db.query(`select 1 from public.events where id = $1 and status = 'published'`, [eventId]);
    return published ? { open: false, is_interested: false } : undefined;
  }
  const [row] = await db.query<StateRow>(`select open, is_interested from private.event_interest_state($1, $2)`, [
    eventId,
    userId,
  ]);
  return row;
}

async function takeRateLimit(db: Db, userId: string) {
  const [{ allowed }] = await db.query<{ allowed: boolean }>(
    `select private.take_rate_limit($1, 'event_interest', $2, $3::interval) as allowed`,
    [userId, INTEREST_RATE_LIMIT.hits, INTEREST_RATE_LIMIT.window],
  );
  if (!allowed) throw tooManyRequests("Too many requests. Try again in a few minutes.", windowSeconds(INTEREST_RATE_LIMIT.window));
}

const toMine = (row: StateRow): MyEventInterest => ({ interested: row.open && row.is_interested, open: row.open });

/** GET /api/events/[eventId]/interested/me — whether the caller has tapped "I'm going". 404 unless published. */
export const getMyInterest: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  const row = await readState(db, eventId, caller.userId);
  if (!row) throw new HttpError(404, NOT_FOUND);
  return okPrivate(toMine(row));
};

/**
 * PUT /api/events/[eventId]/interested/me — "I'm going" without a ticket.
 * Verified email (403), rate-limited (429); the event must be published
 * (404), Sheltüh-ticketed and not ended (409), all re-checked under a lock by
 * private.set_event_interest. Idempotent. A ticket holder may tap too, and is
 * then in both GET /going numbers (going.ts INTERESTED_COUNT: no exclusion).
 * 503 `event_interest_unavailable` until the migration is applied.
 */
export const putMyInterest: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireVerifiedCaller(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  if (!(await eventInterestReady(db))) {
    throw new HttpError(503, "This isn't available yet. Try again later.", undefined, { code: "event_interest_unavailable" });
  }
  await takeRateLimit(db, caller.userId);

  const [{ result }] = await db.query<{ result: string }>(`select private.set_event_interest($1, $2) as result`, [
    eventId,
    caller.userId,
  ]);
  switch (result) {
    case "interested":
      break;
    case "event_unavailable":
      throw new HttpError(404, NOT_FOUND);
    case "external":
      throw new HttpError(409, "This event's tickets are sold elsewhere.", undefined, { code: "external" });
    case "ended":
      throw new HttpError(409, "This event has ended.", undefined, { code: "ended" });
    case "user_unavailable":
      throw new HttpError(401, "Sign in again.");
    default:
      throw new Error(`Unexpected set_event_interest result: ${result}`);
  }

  const row = await readState(db, eventId, caller.userId);
  if (!row) throw new HttpError(404, NOT_FOUND);
  return okPrivate(toMine(row));
};

/**
 * DELETE /api/events/[eventId]/interested/me — undo. Idempotent, works in any
 * event state (an unpublished one too: `open` false), needs no verified email
 * (withdrawing is never blocked), but shares the rate limit.
 */
export const deleteMyInterest: Handler<{ eventId: string }> = async (req, { eventId }, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  await takeRateLimit(db, caller.userId);
  // Before the migration nobody can have tapped: nothing to undo.
  if (await eventInterestReady(db)) await db.query(`select private.unset_event_interest($1, $2)`, [eventId, caller.userId]);
  return okPrivate({ interested: false, open: (await readState(db, eventId, caller.userId))?.open ?? false } satisfies MyEventInterest);
};
