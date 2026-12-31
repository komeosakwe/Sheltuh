import { PROFILE_PAST_EVENT_LIMIT } from "@/lib/organiser-profile";
import type { Deps } from "../deps";
import { withEventGroups } from "../event-groups";
import { HttpError, okPublic } from "../http";
import { EVENT_SELECT, PUBLIC_EVENT_SELECT, findPublicOrganiserRow, toPublicEventFromRow, toPublicOrganiserProfile } from "../records";
import type { Handler } from "../route";
import { queryWithTicketsLeft } from "../ticket-holds";
import type { PublicOrganiserProfile } from "../types";
import { PUBLIC_EVENTS_CACHE_CONTROL } from "./public-events";

/** Most upcoming events a profile lists (lib/similar-events.ts ORGANISER_PROFILE_EVENT_LIMIT says "24+ upcoming"). */
export const PROFILE_EVENT_LIMIT = 24;

const NOT_FOUND = "Organiser not found.";

/**
 * An approved organiser's public profile, by their id or their page's address
 * (slug), or null for anything else (pending, rejected, suspended, unknown, or
 * neither a uuid nor a slug). The one read behind
 * GET /api/organisers/[organiserId]/profile and the profile page's own server
 * render (lib/server/event-page.ts). Only public columns are read
 * (findPublicOrganiserRow), events are published ones in the public event
 * shape (up to PROFILE_EVENT_LIMIT upcoming and, separately, the
 * PROFILE_PAST_EVENT_LIMIT most recent past ones, shared with the page in
 * lib/organiser-profile.ts; four indexed queries at most), and nothing
 * depends on who's asking. `req` only names the request if the other dates
 * can't be read (withEventGroups).
 */
export async function readPublicOrganiserProfile(
  idOrSlug: string,
  req: Request,
  deps: Pick<Deps, "db" | "defer">,
): Promise<PublicOrganiserProfile | null> {
  const { db } = deps;
  const row = await findPublicOrganiserRow(db, idOrSlug);
  if (!row) return null;
  const organiserId = row.id as string;

  // One instant for both queries, so an event ending between them can't be
  // listed twice or not at all.
  const now = new Date().toISOString();
  const upcoming = await queryWithTicketsLeft(
    db,
    `${PUBLIC_EVENT_SELECT} where e.organiser_id = $1 and e.status = 'published' and e.ends_at > $2::timestamptz
     order by e.starts_at, e.id limit $3`,
    [organiserId, now, PROFILE_EVENT_LIMIT],
  );
  const recent = await db.query(
    `${EVENT_SELECT} where e.organiser_id = $1 and e.status = 'published' and e.ends_at <= $2::timestamptz
     order by e.starts_at desc, e.id limit $3`,
    [organiserId, now, PROFILE_PAST_EVENT_LIMIT],
  );

  return toPublicOrganiserProfile(
    row,
    // Only the upcoming ones say they have other dates: a past one is a record of that night.
    await withEventGroups(upcoming.map(toPublicEventFromRow), req, deps),
    recent.map(toPublicEventFromRow),
  );
}

/**
 * GET /api/organisers/[organiserId]/profile — public, unauthenticated. The
 * segment is the organiser's id or their page's address (slug), and either
 * answers the same profile. Only an approved organiser has a profile; anything
 * else (pending, rejected, unknown, or neither) is the same 404
 * (readPublicOrganiserProfile). Nothing depends
 * on who's asking, so a 200 is shared at the CDN like the feed
 * (PUBLIC_EVENTS_CACHE_CONTROL: up to about 3 minutes stale, an organiser's
 * own edits included). Errors are `private, no-store`.
 */
export const getPublicOrganiserProfile: Handler<{ organiserId: string }> = async (req, { organiserId }, deps) => {
  const profile = await readPublicOrganiserProfile(organiserId, req, deps);
  if (!profile) throw new HttpError(404, NOT_FOUND);
  return okPublic(profile, PUBLIC_EVENTS_CACHE_CONTROL);
};
