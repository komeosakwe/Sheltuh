import {
  CONTENT_MAX,
  campaignUrl as normalCampaignUrl,
  isChannel,
  isKind,
  isStage,
  postedUrl as normalPostedUrl,
  MAX_CAMPAIGN_EVENTS,
  type ContentBoard,
  type ContentCampaign,
  type ContentEventRef,
  type ContentItem,
  type ContentItemInput,
  type TrackingLinkChoice,
} from "@/lib/content-board";
import { contentBoardEnabled } from "@/lib/content-board-flag";
import { requireCaller, type Caller } from "../auth";
import { PG_UNDEFINED_FUNCTION, PG_UNDEFINED_TABLE, pgErrorCode, type Db } from "../db";
import type { Deps } from "../deps";
import { createdPrivate, HttpError, noContentPrivate, okPrivate, readJson } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { fail } from "../validation";
import { isSalesTeam, salesTeamMembers } from "./sales-board";

/**
 * The content board (docs/architecture-content-board.md): content ideas,
 * scripts, posts, campaigns and the publishing schedule. Admins and the sales
 * role only; anyone else, and everyone while NEXT_PUBLIC_CONTENT_BOARD is off,
 * gets a 404, as if it weren't there. Signed out (with the flag on): 401.
 * Every response is `private, no-store`. Nothing here posts to a social
 * network or sends email.
 */

const NOT_FOUND = "Not found.";
const ITEM_GONE = "This item isn’t on the board any more.";
const CAMPAIGN_GONE = "This campaign isn’t there any more.";
const CHANGED = "Someone else changed this. Look again before you save.";

/** 404 with the flag off or for anyone but an admin or the sales role; 401 signed out. */
async function requireContentAccess(req: Request, deps: Deps): Promise<Caller> {
  if (!contentBoardEnabled()) throw new HttpError(404, NOT_FOUND);
  const caller = await requireCaller(req, deps.verifyAccessToken);
  if (!caller.isAdmin && !caller.isSales) throw new HttpError(404, NOT_FOUND);
  return caller;
}

/** Until 20270107000000_content_board.sql is run, the board answers 503. */
function withContentBoard<P extends Record<string, string>>(handler: (req: Request, params: P, deps: Deps, caller: Caller) => Promise<Response>): Handler<P> {
  return async (req, params, deps) => {
    const caller = await requireContentAccess(req, deps);
    try {
      return await handler(req, params, deps, caller);
    } catch (err) {
      const code = pgErrorCode(err);
      if (code === PG_UNDEFINED_TABLE || code === PG_UNDEFINED_FUNCTION) {
        const [row] = await deps.db.query<{ missing: boolean }>(`select to_regclass('private.content_items') is null as missing`).catch(() => []);
        if (row?.missing) {
          console.warn("Content board: migration 20270107000000_content_board.sql isn't applied; the board is off until it is.");
          throw new HttpError(503, "The content board can’t be used until the database is updated.");
        }
      }
      throw err;
    }
  };
}

const iso = (at: string | Date | null) => (at === null ? null : new Date(at).toISOString());

interface ItemRow {
  id: string;
  title: string;
  kind: ContentItem["kind"];
  channel: ContentItem["channel"];
  stage: ContentItem["stage"];
  event_id: string | null;
  campaign_id: string | null;
  campaign_url: string;
  tracking_link_id: string | null;
  script: string;
  scheduled_at: string | Date | null;
  posted_url: string;
  owner_id: string | null;
  notes: string;
  version: number;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
  link_label: string | null;
  /** Whether the tracking link's organiser is linked to someone in the sales tracker (SALES_SEES). */
  link_linked: boolean | null;
  views: string | number | null;
  tickets: string | number | null;
}

/**
 * SQL: whether the sales role may see event `$ev`'s figures: its organiser is
 * linked (by an admin: only an admin links accounts, handlers/sales.ts) to
 * someone in the sales tracker, whose totals the sales board already shows
 * it. An admin sees every event's.
 */
const salesSees = (ev: string) => `exists (select 1 from public.events se join private.sales_people sp on sp.organiser_id = se.organiser_id where se.id = ${ev})`;

/** Whether the sales role may see this event's tracking links and their figures (salesSees). */
async function maySeeEventFigures(db: Db, caller: Caller, eventId: string): Promise<boolean> {
  if (caller.isAdmin) return true;
  const [row] = await db.query<{ ok: boolean }>(`select ${salesSees("$1")} as ok`, [eventId]);
  return row?.ok === true;
}

/**
 * Items with what their tracking link brought in: the same counts as the
 * organiser's tracking links (handlers/tracking-links.ts): the link's views
 * and its paid orders and tickets, all time. No new tracking.
 */
const ITEM_SELECT = `
  select i.id, i.title, i.kind, i.channel, i.stage, i.event_id, i.campaign_id, i.campaign_url, i.tracking_link_id, i.script,
         i.scheduled_at, i.posted_url, i.owner_id, i.notes, i.version, i.created_by, i.updated_by, i.created_at, i.updated_at,
         tl.label as link_label, case when tl.id is not null then ${salesSees("tl.event_id")} end as link_linked, r.views, s.tickets
    from private.content_items i
    left join public.event_tracking_links tl on tl.id = i.tracking_link_id
    left join lateral (
      select coalesce(sum(v.views), 0)::bigint as views from public.event_view_counts v where v.event_id = tl.event_id and v.link_code = tl.code
    ) r on tl.id is not null
    left join lateral (
      select coalesce(sum((select coalesce(sum((li ->> 'quantity')::int * coalesce((li ->> 'admits')::int, 1)), 0) from jsonb_array_elements(o.line_items) li)), 0)::bigint as tickets
        from public.orders o
       where o.event_id = tl.event_id and o.status = 'paid' and o.tracking_code = tl.code
    ) s on tl.id is not null`;

/** An item as `caller` may see it: without its results for the sales role unless salesSees. */
function toItem(r: ItemRow, caller: Caller): ContentItem {
  return {
    id: r.id,
    title: r.title,
    kind: r.kind,
    channel: r.channel,
    stage: r.stage,
    eventId: r.event_id,
    campaignId: r.campaign_id,
    campaignUrl: r.campaign_url,
    trackingLinkId: r.tracking_link_id,
    script: r.script,
    scheduledAt: iso(r.scheduled_at),
    postedUrl: r.posted_url,
    ownerId: r.owner_id,
    notes: r.notes,
    version: r.version,
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
    results:
      r.tracking_link_id && r.link_label !== null && (caller.isAdmin || r.link_linked === true)
        ? { label: r.link_label, views: Number(r.views ?? 0), ticketsSold: Number(r.tickets ?? 0) }
        : null,
  };
}

async function loadItem(db: Db, itemId: string, caller: Caller): Promise<ContentItem | null> {
  const [row] = await db.query<ItemRow>(`${ITEM_SELECT} where i.id = $1`, [itemId]);
  return row ? toItem(row, caller) : null;
}

interface CampaignRow {
  id: string;
  name: string;
  goal: string;
  starts_on: string | Date | null;
  ends_on: string | Date | null;
  version: number;
  created_by: string | null;
  updated_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

const dayOf = (value: string | Date | null) => (value === null ? null : typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10));

async function loadCampaigns(db: Db, ids?: string[]): Promise<ContentCampaign[]> {
  const where = ids ? `where c.id = any($1::uuid[])` : "";
  const [rows, links] = await Promise.all([
    db.query<CampaignRow>(
      `select c.id, c.name, c.goal, c.starts_on::text as starts_on, c.ends_on::text as ends_on, c.version, c.created_by, c.updated_by, c.created_at, c.updated_at
         from private.content_campaigns c ${where} order by c.starts_on nulls last, c.name, c.id`,
      ids ? [ids] : [],
    ),
    db.query<{ campaign_id: string; event_id: string }>(
      `select ce.campaign_id, ce.event_id from private.content_campaign_events ce join public.events e on e.id = ce.event_id
        ${ids ? "where ce.campaign_id = any($1::uuid[])" : ""} order by e.starts_at, e.id`,
      ids ? [ids] : [],
    ),
  ]);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    goal: r.goal,
    startsOn: dayOf(r.starts_on),
    endsOn: dayOf(r.ends_on),
    eventIds: links.filter((link) => link.campaign_id === r.id).map((link) => link.event_id),
    version: r.version,
    createdBy: r.created_by,
    updatedBy: r.updated_by,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  }));
}

const EVENT_COLUMNS = `e.id, e.title, e.slug, e.starts_at`;
const toEvent = (r: { id: string; title: string; slug: string; starts_at: string | Date }): ContentEventRef => ({
  id: r.id,
  title: r.title,
  slug: r.slug,
  startsAt: iso(r.starts_at)!,
});

/** GET /api/admin/content — the whole board: items, campaigns, the team and the events they're linked to. */
export const getContentBoard: Handler = withContentBoard(async (_req, _params, { db }, caller) => {
  const [rows, campaigns, team] = await Promise.all([
    db.query<ItemRow>(`${ITEM_SELECT} order by i.created_at, i.id`),
    loadCampaigns(db),
    salesTeamMembers(db),
  ]);
  const items = rows.map((row) => toItem(row, caller));
  const eventIds = [...new Set([...items.flatMap((item) => (item.eventId ? [item.eventId] : [])), ...campaigns.flatMap((c) => c.eventIds)])];
  const events = eventIds.length
    ? (await db.query<Parameters<typeof toEvent>[0]>(`select ${EVENT_COLUMNS} from public.events e where e.id = any($1::uuid[]) order by e.starts_at, e.id`, [eventIds])).map(toEvent)
    : [];
  const board: ContentBoard = { me: caller.userId, team, items, campaigns, events };
  return okPrivate(board);
});

/** How many events a search returns. */
const EVENT_SEARCH_LIMIT = 20;

/**
 * GET /api/admin/content/events?q= — published events to link, by title or
 * slug: ones still to come and ones that ended in the last 60 days, soonest
 * first. Titles and dates only.
 */
export const searchContentEvents: Handler = withContentBoard(async (req, _params, { db }) => {
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await db.query<Parameters<typeof toEvent>[0]>(
    `select ${EVENT_COLUMNS} from public.events e
      where e.status = 'published' and e.ends_at > now() - interval '60 days'
        and ($1 = '' or e.title ilike $2 or e.slug ilike $2)
      order by e.starts_at, e.id
      limit ${EVENT_SEARCH_LIMIT}`,
    [q, pattern],
  );
  return okPrivate({ events: rows.map(toEvent) });
});

/**
 * GET /api/admin/content/events/[eventId]/links — a published event's tracking
 * links (made by its organiser) to pick from. 404 for an event that isn't
 * published, and for the sales role an event whose organiser isn't linked to
 * anyone in the sales tracker (salesSees).
 */
export const listContentTrackingLinks: Handler<{ eventId: string }> = withContentBoard(async (_req, { eventId }, { db }, caller) => {
  if (!isUuid(eventId)) throw new HttpError(404, NOT_FOUND);
  const [event] = await db.query(`select 1 from public.events where id = $1 and status = 'published'`, [eventId]);
  if (!event || !(await maySeeEventFigures(db, caller, eventId))) throw new HttpError(404, NOT_FOUND);
  const links = await db.query<TrackingLinkChoice>(
    `select l.id, l.label from public.event_tracking_links l where l.event_id = $1 order by l.created_at desc, l.id`,
    [eventId],
  );
  return okPrivate({ links });
});

/** Control, format (zero-width, bidi), line and paragraph separator characters: not in a title or name. */
const UNSAFE_LINE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
/** In long text, line breaks and tabs are fine; other control characters aren't. */
const UNSAFE_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

function line(raw: unknown, field: string, max: number, errors: Record<string, string>, empty: string): string {
  const value = typeof raw === "string" ? raw.normalize("NFC").trim() : "";
  if (!value) errors[field] = empty;
  else if ([...value].length > max) errors[field] = `Keep it to ${max} characters or fewer.`;
  else if (UNSAFE_LINE.test(value)) errors[field] = "Use letters, numbers, spaces and punctuation only.";
  return value;
}

function text(raw: unknown, field: string, max: number, errors: Record<string, string>): string {
  if (raw !== undefined && raw !== null && typeof raw !== "string") {
    errors[field] = "Enter text.";
    return "";
  }
  const value = (raw ?? "").normalize("NFC").replace(/\r\n?/g, "\n");
  if (value.length > max) errors[field] = `Keep it to ${max.toLocaleString("en-AU")} characters or fewer.`;
  else if (UNSAFE_TEXT.test(value)) errors[field] = "Remove the hidden characters.";
  return value.trim() ? value : "";
}

function optionalId(raw: unknown, field: string, errors: Record<string, string>, wrong: string): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !isUuid(raw)) {
    errors[field] = wrong;
    return null;
  }
  return raw.toLowerCase();
}

const ITEM_FIELDS = ["title", "kind", "channel", "stage", "eventId", "campaignId", "campaignUrl", "trackingLinkId", "script", "scheduledAt", "postedUrl", "ownerId", "notes"] as const;

/**
 * Checks a whole item, as it would be saved. 400 with each field's error.
 * `current`: the item as it is (a change): its event, tracking link and owner
 * are checked again only when they change, so an item keeps what it was given.
 */
async function checkItem(db: Db, deps: Deps, body: Record<string, unknown>, caller: Caller, current: ContentItem | null): Promise<ContentItemInput> {
  const errors: Record<string, string> = {};
  const title = line(body.title, "title", CONTENT_MAX.title, errors, "Give it a title.");
  if (!isKind(body.kind)) errors.kind = "Choose a type.";
  if (!isChannel(body.channel)) errors.channel = "Choose a channel.";
  const stage = body.stage ?? "idea";
  if (!isStage(stage)) errors.stage = "Choose a stage.";
  const eventId = optionalId(body.eventId, "eventId", errors, "Choose an event.");
  const campaignId = optionalId(body.campaignId, "campaignId", errors, "Choose a campaign.");
  const trackingLinkId = optionalId(body.trackingLinkId, "trackingLinkId", errors, "Choose a tracking link.");
  const ownerId = optionalId(body.ownerId, "ownerId", errors, "Choose who owns it.");

  const rawCampaignUrl = typeof body.campaignUrl === "string" ? body.campaignUrl.trim() : body.campaignUrl == null ? "" : null;
  const campaignUrl = rawCampaignUrl === null ? null : normalCampaignUrl(rawCampaignUrl, deps.siteUrl());
  if (campaignUrl === null || campaignUrl.length > CONTENT_MAX.url) {
    errors.campaignUrl = "Use a link from Campaign links to the home page or an event, with a source, medium and campaign.";
  }
  const rawPostedUrl = typeof body.postedUrl === "string" ? body.postedUrl.trim() : body.postedUrl == null ? "" : null;
  const postedUrl = rawPostedUrl === null ? null : normalPostedUrl(rawPostedUrl);
  if (postedUrl === null || postedUrl.length > CONTENT_MAX.url) errors.postedUrl = "Enter the post’s link, starting https://.";

  let scheduledAt: string | null = null;
  if (body.scheduledAt !== null && body.scheduledAt !== undefined && body.scheduledAt !== "") {
    const at = typeof body.scheduledAt === "string" ? Date.parse(body.scheduledAt) : NaN;
    // Within a century either way: a typo, not a plan.
    if (Number.isNaN(at) || Math.abs(at - Date.now()) > 100 * 365 * 86_400_000) errors.scheduledAt = "Enter a date and time.";
    else scheduledAt = new Date(at).toISOString();
  }
  if (stage === "scheduled" && !scheduledAt && !errors.scheduledAt) errors.scheduledAt = "Choose when it goes out.";
  if (trackingLinkId && !eventId && !errors.eventId) errors.trackingLinkId = "Choose the event first.";

  const script = text(body.script, "script", CONTENT_MAX.script, errors);
  const notes = text(body.notes, "notes", CONTENT_MAX.notes, errors);

  // What it points at has to exist: a new event published, a new link the event's (and, for the sales role, one
  // whose figures it may see), a new owner on the team.
  const newEvent = eventId !== (current?.eventId ?? null);
  const newLink = trackingLinkId !== (current?.trackingLinkId ?? null) || (newEvent && trackingLinkId !== null);
  if (eventId && newEvent && !errors.eventId && !(await db.query(`select 1 from public.events where id = $1 and status = 'published'`, [eventId])).length) {
    errors.eventId = "Choose a published event.";
  }
  if (campaignId && !errors.campaignId && !(await db.query(`select 1 from private.content_campaigns where id = $1`, [campaignId])).length) {
    errors.campaignId = "That campaign isn’t there any more.";
  }
  if (trackingLinkId && eventId && newLink && !errors.trackingLinkId && !errors.eventId) {
    const [link] = await db.query(`select 1 from public.event_tracking_links where id = $1 and event_id = $2`, [trackingLinkId, eventId]);
    if (!link || !(await maySeeEventFigures(db, caller, eventId))) errors.trackingLinkId = "Choose one of this event’s tracking links.";
  }
  const newOwner = ownerId !== (current?.ownerId ?? null);
  if (ownerId && newOwner && !errors.ownerId && !(await isSalesTeam(db, ownerId))) errors.ownerId = "Choose an admin or someone in sales.";

  if (Object.keys(errors).length) fail(errors);
  return {
    title,
    kind: body.kind as ContentItemInput["kind"],
    channel: body.channel as ContentItemInput["channel"],
    stage: stage as ContentItemInput["stage"],
    eventId,
    campaignId,
    campaignUrl: campaignUrl ?? "",
    trackingLinkId,
    script,
    scheduledAt,
    postedUrl: postedUrl ?? "",
    ownerId,
    notes,
  };
}

const itemValues = (input: ContentItemInput) => [
  input.title,
  input.kind,
  input.channel,
  input.stage,
  input.eventId,
  input.campaignId,
  input.campaignUrl,
  input.trackingLinkId,
  input.script,
  input.scheduledAt,
  input.postedUrl,
  input.ownerId,
  input.notes,
];

/** POST /api/admin/content/items — 201 with the new item. */
export const createContentItem: Handler = withContentBoard(async (req, _params, deps, caller) => {
  const { db } = deps;
  const body = await readJson(req);
  const input = await checkItem(db, deps, body, caller, null);
  const [row] = await db.query<{ id: string }>(
    `insert into private.content_items (title, kind, channel, stage, event_id, campaign_id, campaign_url, tracking_link_id, script, scheduled_at, posted_url, owner_id, notes, created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14) returning id`,
    [...itemValues(input), caller.userId],
  );
  return createdPrivate(await loadItem(db, row.id, caller));
});

/** The item's id from the address, or 404. */
const itemIdOf = (itemId: string) => {
  if (!isUuid(itemId)) throw new HttpError(404, ITEM_GONE);
  return itemId.toLowerCase();
};

/** The version the screen showed: 400 without one. */
function versionOf(body: Record<string, unknown>): number {
  if (typeof body.version !== "number" || !Number.isInteger(body.version) || body.version < 1) fail({ version: "Load the board again, then save." });
  return body.version as number;
}

/**
 * PATCH /api/admin/content/items/[itemId] `{version, ...fields}` — changes only
 * the fields given (a stage move is `{version, stage}`). 409 `item_changed`
 * when someone else has saved it since the screen loaded it; 404 when it's
 * gone. 200 with the item as it is now.
 */
export const updateContentItem: Handler<{ itemId: string }> = withContentBoard(async (req, { itemId: raw }, deps, caller) => {
  const { db } = deps;
  const itemId = itemIdOf(raw);
  const body = await readJson(req);
  const version = versionOf(body);
  const current = await loadItem(db, itemId, caller);
  if (!current) throw new HttpError(404, ITEM_GONE);
  if (current.version !== version) throw new HttpError(409, CHANGED, undefined, { code: "item_changed", item: current });
  const merged: Record<string, unknown> = Object.fromEntries(ITEM_FIELDS.map((field) => [field, field in body ? body[field] : current[field]]));
  // A new event means the old one's tracking link no longer applies.
  if ("eventId" in body && body.eventId !== current.eventId && !("trackingLinkId" in body)) merged.trackingLinkId = null;
  const input = await checkItem(db, deps, merged, caller, current);
  const updated = await db.query<{ id: string }>(
    `update private.content_items
        set title = $1, kind = $2, channel = $3, stage = $4, event_id = $5, campaign_id = $6, campaign_url = $7, tracking_link_id = $8, script = $9,
            scheduled_at = $10, posted_url = $11, owner_id = $12, notes = $13, updated_by = $14, updated_at = now(), version = version + 1
      where id = $15 and version = $16
      returning id`,
    [...itemValues(input), caller.userId, itemId, version],
  );
  if (!updated.length) {
    const now = await loadItem(db, itemId, caller);
    if (!now) throw new HttpError(404, ITEM_GONE);
    throw new HttpError(409, CHANGED, undefined, { code: "item_changed", item: now });
  }
  return okPrivate(await loadItem(db, itemId, caller));
});

/** DELETE /api/admin/content/items/[itemId] — 204; 404 when it's already gone. */
export const deleteContentItem: Handler<{ itemId: string }> = withContentBoard(async (_req, { itemId: raw }, { db }) => {
  const itemId = itemIdOf(raw);
  const deleted = await db.query(`delete from private.content_items where id = $1 returning id`, [itemId]);
  if (!deleted.length) throw new HttpError(404, ITEM_GONE);
  return noContentPrivate();
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function day(raw: unknown, field: string, errors: Record<string, string>): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw !== "string" || !DAY.test(raw) || new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) !== raw) {
    errors[field] = "Enter a date.";
    return null;
  }
  return raw;
}

/** `had`: the campaign's events now (a change): only ones added must be published. */
async function checkCampaign(db: Db, body: Record<string, unknown>, had: readonly string[] = []) {
  const errors: Record<string, string> = {};
  const name = line(body.name, "name", CONTENT_MAX.campaignName, errors, "Give the campaign a name.");
  const goal = text(body.goal, "goal", CONTENT_MAX.goal, errors).trim();
  const startsOn = day(body.startsOn, "startsOn", errors);
  const endsOn = day(body.endsOn, "endsOn", errors);
  if (startsOn && endsOn && endsOn < startsOn) errors.endsOn = "End on or after the start.";
  let eventIds: string[] = [];
  const raw = body.eventIds ?? [];
  if (!Array.isArray(raw) || raw.some((id) => typeof id !== "string" || !isUuid(id))) errors.eventIds = "Choose events from the list.";
  else if (raw.length > MAX_CAMPAIGN_EVENTS) errors.eventIds = `Choose at most ${MAX_CAMPAIGN_EVENTS} events.`;
  else {
    eventIds = [...new Set((raw as string[]).map((id) => id.toLowerCase()))];
    if (eventIds.length) {
      const found = await db.query<{ id: string; status: string }>(`select id, status::text as status from public.events where id = any($1::uuid[])`, [eventIds]);
      const usable = found.filter((e) => e.status === "published" || had.includes(e.id));
      if (usable.length !== eventIds.length) errors.eventIds = "Choose published events.";
    }
  }
  if (Object.keys(errors).length) fail(errors);
  return { name, goal, startsOn, endsOn, eventIds };
}

async function saveCampaign(db: Db, id: string | null, version: number, input: Awaited<ReturnType<typeof checkCampaign>>, by: string) {
  const [row] = await db.query<{ id: string; version: number }>(`select id, version from private.save_content_campaign($1, $2, $3, $4, $5, $6, $7::uuid[], $8)`, [
    id,
    version,
    input.name,
    input.goal,
    input.startsOn,
    input.endsOn,
    input.eventIds,
    by,
  ]);
  return row ?? null;
}

/** POST /api/admin/content/campaigns — 201 with the new campaign. */
export const createContentCampaign: Handler = withContentBoard(async (req, _params, { db }, caller) => {
  const input = await checkCampaign(db, await readJson(req));
  const saved = await saveCampaign(db, null, 1, input, caller.userId);
  const [campaign] = await loadCampaigns(db, [saved!.id]);
  return createdPrivate(campaign);
});

const campaignIdOf = (campaignId: string) => {
  if (!isUuid(campaignId)) throw new HttpError(404, CAMPAIGN_GONE);
  return campaignId.toLowerCase();
};

/** PATCH /api/admin/content/campaigns/[campaignId] `{version, name, goal, startsOn, endsOn, eventIds}` — the whole campaign. 409 `campaign_changed`; 404 gone. */
export const updateContentCampaign: Handler<{ campaignId: string }> = withContentBoard(async (req, { campaignId: raw }, { db }, caller) => {
  const campaignId = campaignIdOf(raw);
  const body = await readJson(req);
  const version = versionOf(body);
  const had = await db.query<{ event_id: string }>(`select event_id from private.content_campaign_events where campaign_id = $1`, [campaignId]);
  const input = await checkCampaign(db, body, had.map((row) => row.event_id));
  const saved = await saveCampaign(db, campaignId, version, input, caller.userId);
  if (!saved) throw new HttpError(404, CAMPAIGN_GONE);
  const [campaign] = await loadCampaigns(db, [campaignId]);
  if (saved.version === 0) throw new HttpError(409, CHANGED, undefined, { code: "campaign_changed", campaign });
  return okPrivate(campaign);
});

/** DELETE /api/admin/content/campaigns/[campaignId] — 204. Its items stay, in no campaign. */
export const deleteContentCampaign: Handler<{ campaignId: string }> = withContentBoard(async (_req, { campaignId: raw }, { db }) => {
  const campaignId = campaignIdOf(raw);
  const deleted = await db.query(`delete from private.content_campaigns where id = $1 returning id`, [campaignId]);
  if (!deleted.length) throw new HttpError(404, CAMPAIGN_GONE);
  return noContentPrivate();
});
