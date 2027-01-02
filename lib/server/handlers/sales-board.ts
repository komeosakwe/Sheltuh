import {
  columnIndex,
  columnOf,
  isOutreach,
  SALES_LOG_KINDS,
  salesDay,
  type SalesAdmin,
  type SalesCard,
  type SalesColumnKey,
  type SalesCrm,
  type SalesLogEntry,
  type SalesLogKind,
  type SalesMark,
  type SalesMove,
  type SalesPerson,
  type SalesRecord,
  type SalesTargets,
} from "@/lib/sales";
import { requireSalesOrAdmin } from "../auth";
import type { Db } from "../db";
import { HttpError, okPrivate } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { salesEmailsReady } from "../sales-emails";
import { salesEventsMissing, withSalesPipeline } from "../sales-pipeline";
import { salesMailStatus } from "./sales-mail";

/**
 * What the sales views read (docs/architecture.md, "Sales tracker"): everyone
 * as a card, and one person with their history. Admins and the sales role only. Someone's account
 * on Sheltüh is totals from `organisers`, `events` and `ticket_types`, and the
 * days of their next and last published events: orders and buyers are never
 * read here.
 */
export const NOT_FOUND = "That person isn’t in sales any more.";

/** Their next event as we were told it; and nobody's, for a database without 20261230000200_sales_event_cycle.sql. */
const EVENT_COLUMNS = `to_char(event_on, 'YYYY-MM-DD') as "eventOn", event_name as "eventName", event_link as "eventLink"`;
const NO_EVENT_COLUMNS = `null::text as "eventOn", '' as "eventName", '' as "eventLink"`;

/** The main address's name and their other addresses (20261231000060_sales_named_emails.sql); and none, without it. */
const NAMED_COLUMNS = `email_label as "emailLabel", coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'email', e.email, 'label', e.label, 'emailSource', e.email_source)
    order by e.position, e.created_at, e.id) from private.sales_person_emails e where e.person_id = sales_people.id), '[]'::jsonb) as "otherEmails"`;
const NO_NAMED_COLUMNS = `'' as "emailLabel", '[]'::jsonb as "otherEmails"`;

const personColumns = (notes: string, events = EVENT_COLUMNS, named = NAMED_COLUMNS) => `id, name, org, email, link, track, stage, next_step as "nextStep", to_char(next_date, 'YYYY-MM-DD') as "nextDate",
  email_source as "emailSource", ${named}, ${notes}, do_not_contact as "doNotContact", created_at as "createdAt",
  step, close_reason as "closeReason", close_note as "closeNote", to_char(ask_again_on, 'YYYY-MM-DD') as "askAgainOn", phone, owner_id as "ownerId",
  source, coalesce(event_type::text, '') as "eventType", event_month as "eventMonth", expected_tickets as "expectedTickets",
  ticket_price_cents as "ticketPriceCents", value_cents as "valueCents", to_char(deadline, 'YYYY-MM-DD') as "deadline", organiser_id as "organiserId",
  ${events}`;
/** For the page before the pipeline (./sales.ts, adminGetSales), which has no events. */
export const PERSON_COLUMNS = personColumns("notes", NO_EVENT_COLUMNS, `'' as "emailLabel"`);
/**
 * How much of someone's notes, and of their latest reply, the board has: only
 * the List's search reads the first there, and Today shows the second. Whole
 * ones (up to 5,000 and 1,000 characters) would take a big tracker past
 * Vercel's 4.5 MB limit on an answer. `notesCut` says there are more notes; all
 * of it comes with the person's record and after every change.
 */
export const BOARD_NOTES = 500;
const BOARD_LATEST = 300;
const boardNotes = `left(notes, ${BOARD_NOTES}) as notes, nullif(char_length(notes) > ${BOARD_NOTES}, false) as "notesCut"`;

/** What an admin (`u`, and their profile `pr`) is called: their profile's name, or one made from their email address, which is never sent. */
const NAME = `coalesce(pr.display_name, nullif(btrim(initcap(regexp_replace(split_part(u.email, '@', 1), '[^[:alnum:]]+', ' ', 'g'))), ''), 'Admin')`;
const nameOf = (id: string) => `(select ${NAME} from auth.users u left join public.profiles pr on pr.user_id = u.id where u.id = ${id})`;

export const LOG_COLUMNS = `id, person_id as "personId", kind, note, created_at as "createdAt", left(mail_key, 16) as "emailKey", ${nameOf("sales_log.created_by")} as by`;

/**
 * The sales team: admin and sales accounts (app_metadata role, ../auth.ts) that
 * can sign in, as adminReviewRecipients (../email-outbox.ts) finds admins. Who
 * can own someone, and who the board lists as owners.
 */
const SALES_TEAM = `u.raw_app_meta_data ->> 'role' in ('admin', 'sales') and u.email is not null and u.email_confirmed_at is not null
  and (u.banned_until is null or u.banned_until <= now()) and u.deleted_at is null`;

export const toIso = <T extends { createdAt: string | Date }>(row: T) => ({ ...row, createdAt: iso(row.createdAt) });
const iso = (at: string | Date) => new Date(at).toISOString();

const OUTREACH = SALES_LOG_KINDS.filter(isOutreach).map((kind) => `'${kind}'`).join(", ");

interface CardRow {
  tries: number;
  emails: number;
  first_try: Date | null;
  last_try: Date | null;
  first_contact: Date | null;
  replied: boolean;
  talked: boolean;
  latest_kind: Exclude<SalesLogKind, "note"> | null;
  latest_note: string | null;
  latest_at: Date | null;
  stage_at: Date | null;
  started_at: Date | null;
  been: SalesColumnKey[] | null;
  account_name: string | null;
  account_approved: boolean;
  live_events: number;
  tickets_sold: number;
  next_event_on: string | null;
  last_event_on: string | null;
}

/** Whether a move's column counts as reached. One Gmail made only does while what it read is still in the log. */
const counts = (stage: string, step: string) => `(${stage} <> 'closed' and (v.by_hand or ${step} <> '' or case ${stage}
  when 'talking' then a.talked when 'contacted' then a.tries > 0 else true end))`;

/** The board's everyone, or the whole of who `where` finds. */
const cardSql = (where: string | undefined, events: string, named: string) => `
  with p as (select ${personColumns(where ? "notes" : boardNotes, events, named)} from private.sales_people ${where ?? ""})
  select p.*, a.*, l.kind as latest_kind,
         ${where ? "l.note" : `case when char_length(l.note) > ${BOARD_LATEST} then left(l.note, ${BOARD_LATEST}) || '…' else l.note end`} as latest_note, l.created_at as latest_at, m.*,
         o.display_name as account_name, o.status = 'approved' as account_approved, e.live_events, e.tickets_sold, e.next_event_on, e.last_event_on
    from p
    cross join lateral (
      select count(*) filter (where kind in (${OUTREACH}))::int as tries, count(*) filter (where kind = 'email')::int as emails,
             min(created_at) filter (where kind in (${OUTREACH})) as first_try, max(created_at) filter (where kind in (${OUTREACH})) as last_try,
             min(created_at) filter (where kind <> 'note') as first_contact,
             coalesce(bool_or(kind = 'reply'), false) as replied, coalesce(bool_or(kind in ('reply', 'meeting')), false) as talked
        from private.sales_log where person_id = p.id and not removed
    ) a
    left join lateral (
      select kind, note, created_at from private.sales_log
       where person_id = p.id and not removed and kind <> 'note' order by created_at desc, id desc limit 1
    ) l on true
    cross join lateral (
      select max(v.moved_at) filter (where v.track = p.track and v.stage = p.stage and v.step = p.step) as stage_at,
             min(v.moved_at) filter (where v.by_hand and v.from_stage in ('todo', 'closed') and v.stage in ('contacted', 'talking', 'won')
                                       and (v.back_at is null or v.moved_at > v.back_at)) as started_at,
             array_agg(distinct coalesce(nullif(v.step, ''), v.stage)) filter (where v.track = p.track and ${counts("v.stage", "v.step")})
               -- Where they already were when moves began to be recorded.
               || array_agg(coalesce(nullif(v.from_step, ''), v.from_stage)) filter (where v.n = 1 and v.from_track = p.track and ${counts("v.from_stage", "v.from_step")}) as been
        from (select *, max(moved_at) filter (where stage = 'todo') over () as back_at, row_number() over (order by moved_at, id) as n
                from private.sales_moves where person_id = p.id) v
    ) m
    left join public.organisers o on o.id = p."organiserId"
    cross join lateral (
      select count(*) filter (where x.live)::int as live_events, coalesce(sum(x.sold), 0)::int as tickets_sold,
             to_char((array_agg(x.starts_at at time zone x.time_zone order by x.starts_at) filter (where x.live))[1], 'YYYY-MM-DD') as next_event_on,
             to_char((array_agg(x.ends_at at time zone x.time_zone order by x.ends_at desc) filter (where x.over))[1], 'YYYY-MM-DD') as last_event_on
        from (select ev.status = 'published' and ev.ends_at > now() as live, ev.status = 'published' and ev.ends_at <= now() as over,
                     ev.starts_at, ev.ends_at, ev.time_zone,
                     (select sum(t.quantity_sold) from public.ticket_types t where t.event_id = ev.id) as sold
                from public.events ev where ev.organiser_id = o.id) x
    ) e
   order by p."createdAt", p.id`;

function toCard(row: SalesPerson & CardRow & { otherEmails: SalesCard["emails"] }): SalesCard {
  const {
    tries, emails, first_try, last_try, first_contact, replied, talked, latest_kind, latest_note, latest_at, stage_at, started_at, been,
    account_name, account_approved, live_events, tickets_sold, next_event_on, last_event_on, otherEmails, ...person
  } = row;
  // Moved past To contact by hand with nothing logged by that day: whoever moved them had been in touch.
  const moved = started_at && person.stage !== "todo" && !(first_contact && salesDay(first_contact) <= salesDay(started_at)) ? [started_at] : [];
  const contacted = [...moved, ...(first_try && last_try ? [first_try, last_try] : [])].map((at) => new Date(at).getTime());
  const reached = [
    ...(been ?? []),
    ...(person.stage === "closed" ? [] : [columnOf(person)]),
    ...(contacted.length > 0 ? (["contacted"] as const) : []),
    ...(talked ? (["talking"] as const) : []),
  ].reduce<SalesColumnKey>((far, key) => (columnIndex(person.track, key) > columnIndex(person.track, far) ? key : far), "todo");
  return {
    ...toIso(person),
    emails: otherEmails,
    activity: {
      tries: tries + moved.length,
      emails,
      contactedAt: contacted.length > 0 ? iso(new Date(Math.min(...contacted))) : null,
      lastTryAt: contacted.length > 0 ? iso(new Date(Math.max(...contacted))) : null,
      replied,
      latest: latest_kind && latest_at ? { kind: latest_kind, note: latest_note ?? "", at: iso(latest_at) } : null,
      reached,
      stageAt: stage_at && iso(stage_at),
    },
    account:
      account_name === null
        ? null
        : { name: account_name, approved: account_approved, liveEvents: live_events, ticketsSold: tickets_sold, nextEventOn: next_event_on, lastEventOn: last_event_on },
  };
}

/** Everyone, oldest first, with long notes cut (BOARD_NOTES); or these people, whole and in this order, without any who are gone. */
export async function salesCards(db: Db, ids?: readonly string[]): Promise<SalesCard[]> {
  // The code can be live before the event columns are, and before other addresses: everyone is read without them.
  const named = (await salesEmailsReady(db)) ? NAMED_COLUMNS : NO_NAMED_COLUMNS;
  const read = async <T extends object>(where?: string, params?: unknown[]): Promise<T[]> => {
    try {
      return await db.query<T>(cardSql(where, EVENT_COLUMNS, named), params);
    } catch (err) {
      if (!(await salesEventsMissing(db, err))) throw err;
      return db.query<T>(cardSql(where, NO_EVENT_COLUMNS, named), params);
    }
  };
  if (!ids) {
    const everyone = await read<SalesPerson & CardRow & { otherEmails: SalesCard["emails"] } & { notesCut: true | null }>();
    return everyone.map(({ notesCut, ...row }) => ({ ...toCard(row), ...(notesCut && { notesCut }) }));
  }
  const rows = await read<SalesPerson & CardRow & { otherEmails: SalesCard["emails"] }>("where id = any($1::uuid[])", [ids]);
  const cards = new Map(rows.map((row) => [row.id, toCard(row)]));
  return ids.flatMap((id) => cards.get(id) ?? []);
}

/** 404 when they aren't there. */
export async function salesCard(db: Db, personId: string): Promise<SalesCard> {
  const [card] = isUuid(personId) ? await salesCards(db, [personId.toLowerCase()]) : [];
  if (!card) throw new HttpError(404, NOT_FOUND);
  return card;
}

export async function salesTargets(db: Db): Promise<SalesTargets> {
  const rows = await db.query<{ track: keyof SalesTargets; per_day: number }>(`select track, per_day from private.sales_targets`);
  return { host: 0, venue: 0, sponsor: 0, funding: 0, ...Object.fromEntries(rows.map((row) => [row.track, row.per_day])) };
}

/** The team, admin and sales accounts, by name (the sales tracker's owners, the content board's too). */
export function salesTeamMembers(db: Db): Promise<SalesAdmin[]> {
  return db.query<SalesAdmin>(
    `select u.id, ${NAME} as name from auth.users u left join public.profiles pr on pr.user_id = u.id where ${SALES_TEAM} order by name, u.id`,
  );
}

export async function isSalesTeam(db: Db, userId: string): Promise<boolean> {
  return (await db.query(`select 1 from auth.users u where u.id = $1 and ${SALES_TEAM}`, [userId])).length > 0;
}

/** GET /api/admin/sales/board — what the four views share: everyone without their history, the team (`admins`: admin and sales accounts), targets, the week's emails, and the Gmail link when it's on. */
export const adminGetSalesCrm: Handler = withSalesPipeline(async (req, _params, deps) => {
  const { db } = deps;
  const admin = await requireSalesOrAdmin(req, deps.verifyAccessToken);
  const [people, admins, targets, [emails], mail] = await Promise.all([
    salesCards(db),
    salesTeamMembers(db),
    salesTargets(db),
    // An email to several people is an entry for each, with one key.
    db.query<SalesCrm["emails"]>(
      `select count(distinct coalesce(mail_key, id::text)) filter (where kind = 'email')::int as week, count(*) filter (where kind = 'reply')::int as replies
         from private.sales_log
        where not removed and created_at >= date_trunc('week', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne'`,
    ),
    salesMailStatus(deps, admin),
  ]);
  const crm: SalesCrm = { me: admin.userId, admins, people, targets, emails, mail };
  return okPrivate(crm);
});

/** GET /api/admin/sales/people/[personId] — one person, everything logged about them, every move and every do-not-contact mark, oldest first. 404. */
export const adminGetSalesPerson: Handler<{ personId: string }> = withSalesPipeline(async (req, { personId }, { db, verifyAccessToken }) => {
  await requireSalesOrAdmin(req, verifyAccessToken);
  const person = await salesCard(db, personId);
  const [log, moves, marks] = await Promise.all([
    db.query<SalesLogEntry>(`select ${LOG_COLUMNS} from private.sales_log where person_id = $1 and not removed order by created_at, id`, [person.id]),
    db.query<Omit<SalesMove, "at"> & { at: Date }>(
      `select id, track, stage, step, close_reason as "closeReason", close_note as "closeNote", moved_at as at, ${nameOf("sales_moves.moved_by")} as by
         from private.sales_moves where person_id = $1 order by moved_at, id`,
      [person.id],
    ),
    db.query<Omit<SalesMark, "at"> & { at: Date }>(
      `select id, do_not_contact as "doNotContact", marked_at as at, ${nameOf("sales_marks.marked_by")} as by
         from private.sales_marks where person_id = $1 order by marked_at, id`,
      [person.id],
    ),
  ]);
  const record: SalesRecord = {
    person,
    log: log.map(toIso),
    moves: moves.map((move) => ({ ...move, at: iso(move.at) })),
    marks: marks.map((mark) => ({ ...mark, at: iso(mark.at) })),
  };
  return okPrivate(record);
});
