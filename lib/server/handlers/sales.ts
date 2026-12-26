import {
  MAX_PASTED_PEOPLE,
  SALES_LOG_KINDS,
  SALES_STAGES,
  SALES_TRACKS,
  type SalesBoard,
  type SalesLogEntry,
  type SalesLogKind,
  type SalesPerson,
  type SalesPersonInput,
  type SalesTargets,
} from "@/lib/sales";
import { requireAdmin } from "../auth";
import { PG_CHECK_VIOLATION, PG_UNIQUE_VIOLATION, pgConstraint, pgErrorCode, type Db } from "../db";
import { isPlainEmailAddress } from "../email-address";
import { createdPrivate, HttpError, noContentPrivate, okPrivate, readJson } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { salesPrivacyMissing } from "../sales-privacy";
import { fail } from "../validation";
import { salesMailStatus } from "./sales-mail";

/**
 * The sales tracker (docs/architecture.md, "Sales tracker"): admins only, and
 * shared between them. Nothing here emails anyone. Every response is
 * `private, no-store`; people's details are never logged.
 */
const NOT_FOUND = "That person isn’t in the tracker any more.";
const EMAIL_TAKEN = "Someone with this email is already in the tracker.";
const STOPPED = "They asked us not to contact them, so they can’t be added.";

const PERSON_COLUMNS = `id, name, org, email, link, track, stage, next_step as "nextStep", to_char(next_date, 'YYYY-MM-DD') as "nextDate",
  email_source as "emailSource", notes, do_not_contact as "doNotContact", created_at as "createdAt",
  step, close_reason as "closeReason", close_note as "closeNote", to_char(ask_again_on, 'YYYY-MM-DD') as "askAgainOn", phone, owner_id as "ownerId",
  source, coalesce(event_type::text, '') as "eventType", event_month as "eventMonth", expected_tickets as "expectedTickets",
  ticket_price_cents as "ticketPriceCents", value_cents as "valueCents", to_char(deadline, 'YYYY-MM-DD') as "deadline", organiser_id as "organiserId"`;
/** An admin's name: the one on their profile, or else made from their email address, which is never sent. */
const ADMIN_NAME = `select coalesce(max(pr.display_name), nullif(btrim(initcap(regexp_replace(split_part(max(u.email), '@', 1), '[^[:alnum:]]+', ' ', 'g'))), ''), 'Admin')
  from auth.users u left join public.profiles pr on pr.user_id = u.id where u.id = `;
const LOG_COLUMNS = `id, person_id as "personId", kind, note, created_at as "createdAt", left(mail_key, 16) as "emailKey",
  case when sales_log.created_by is not null then (${ADMIN_NAME}sales_log.created_by) end as by`;

const toIso = <T extends { createdAt: string | Date }>(row: T) => ({ ...row, createdAt: new Date(row.createdAt).toISOString() });

const TEXT_FIELDS = { name: 200, org: 200, link: 500, nextStep: 200, emailSource: 500, notes: 5000 } as const;
const COLUMNS: Record<keyof SalesPersonInput, string> = {
  name: "name",
  org: "org",
  email: "email",
  link: "link",
  track: "track",
  stage: "stage",
  nextStep: "next_step",
  nextDate: "next_date",
  emailSource: "email_source",
  notes: "notes",
  doNotContact: "do_not_contact",
  step: "step",
  closeReason: "close_reason",
  closeNote: "close_note",
  askAgainOn: "ask_again_on",
  phone: "phone",
  ownerId: "owner_id",
  source: "source",
  eventType: "event_type",
  eventMonth: "event_month",
  expectedTickets: "expected_tickets",
  ticketPriceCents: "ticket_price_cents",
  valueCents: "value_cents",
  deadline: "deadline",
  organiserId: "organiser_id",
};

function isRealDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** The person fields a body sets, checked. Fields it leaves out aren't changed. */
function parsePerson(body: Record<string, unknown>): Partial<SalesPersonInput> {
  const errors: Record<string, string> = {};
  const person: Partial<SalesPersonInput> = {};
  for (const [field, max] of Object.entries(TEXT_FIELDS) as [keyof typeof TEXT_FIELDS, number][]) {
    const value = body[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.includes("\0")) errors[field] = "Enter text.";
    else if ([...value.trim()].length > max) errors[field] = `Must be ${max} characters or fewer.`;
    else person[field] = value.trim();
  }
  if (body.email !== undefined) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : null;
    if (email === null || (email && !isPlainEmailAddress(email))) errors.email = "Enter a valid email address.";
    else person.email = email;
  }
  if (body.track !== undefined) {
    const track = SALES_TRACKS.find((value) => value === body.track);
    if (track) person.track = track;
    else errors.track = "Choose hosts, venues, sponsors or funding.";
  }
  if (body.stage !== undefined) {
    const stage = SALES_STAGES.find((value) => value === body.stage);
    if (stage) person.stage = stage;
    else errors.stage = "Choose a stage.";
  }
  if (body.nextDate !== undefined) {
    if (body.nextDate === null || body.nextDate === "") person.nextDate = null;
    else if (typeof body.nextDate === "string" && isRealDay(body.nextDate)) person.nextDate = body.nextDate;
    else errors.nextDate = "Choose a date.";
  }
  if (body.doNotContact !== undefined) {
    if (typeof body.doNotContact === "boolean") person.doNotContact = body.doNotContact;
    else errors.doNotContact = "Choose yes or no.";
  }
  if (Object.keys(errors).length > 0) fail(errors);
  return person;
}

async function readPerson(db: Db, personId: string): Promise<SalesPerson> {
  const [row] = isUuid(personId)
    ? await db.query<SalesPerson>(`select ${PERSON_COLUMNS} from private.sales_people where id = $1`, [personId])
    : [];
  if (!row) throw new HttpError(404, NOT_FOUND);
  return toIso(row);
}

/** Which of these addresses belong to someone who asked us to stop and was then deleted. None before the migration: nobody was remembered. */
async function stoppedAmong(db: Db, emails: (string | undefined)[]): Promise<ReadonlySet<string>> {
  const given = emails.filter(Boolean);
  if (given.length === 0) return new Set();
  try {
    const rows = await db.query<{ email: string }>(
      `select e.email from unnest($1::text[]) as e(email)
         join private.sales_found f on f.address_hash = private.sales_address_hash(e.email)
        where f.stopped`,
      [given],
    );
    return new Set(rows.map((row) => row.email));
  } catch (err) {
    if (await salesPrivacyMissing(db, err)) return new Set();
    throw err;
  }
}

export async function readTargets(db: Db): Promise<SalesTargets> {
  const rows = await db.query<{ track: keyof SalesTargets; per_day: number }>(`select track, per_day from private.sales_targets`);
  return { host: 0, venue: 0, sponsor: 0, funding: 0, ...Object.fromEntries(rows.map((row) => [row.track, row.per_day])) };
}

/** GET /api/admin/sales — everyone in the tracker, everything logged, the daily targets, and the Gmail link when it's on. */
export const adminGetSales: Handler = async (req, _params, deps) => {
  const { db } = deps;
  await requireAdmin(req, deps.verifyAccessToken);
  const [people, log, targets, mail] = await Promise.all([
    db.query<SalesPerson>(`select ${PERSON_COLUMNS} from private.sales_people order by created_at, id`),
    db.query<SalesLogEntry>(`select ${LOG_COLUMNS} from private.sales_log where not removed order by created_at, id`),
    readTargets(db),
    salesMailStatus(deps),
  ]);
  const board: SalesBoard = {
    people: people.map(toIso),
    log: log.map(toIso),
    targets,
    mail,
  };
  return okPrivate(board);
};

/**
 * POST /api/admin/sales/people {people: [...]} — adds 1 to 300 people, all or
 * none. Anyone whose email is already there is left as they are and counted in
 * `skipped`. 400 with the first problem, naming its line. Someone who asked us
 * to stop and was then deleted isn't added: 409 on their own, left out of a
 * list and counted in `stopped`.
 */
export const adminAddSalesPeople: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const list = body.people;
  if (!Array.isArray(list) || list.length === 0) fail({ people: "Add at least one person." });
  if (list.length > MAX_PASTED_PEOPLE) fail({ people: `Add at most ${MAX_PASTED_PEOPLE} at a time.` });
  const rows = list.map((item: unknown, index) => {
    const at = list.length > 1 ? `Line ${index + 1}: ` : "";
    if (typeof item !== "object" || item === null) fail({ people: `${at}Enter a name, business or email.` });
    let person: Partial<SalesPersonInput>;
    try {
      person = parsePerson(item as Record<string, unknown>);
    } catch (err) {
      if (list.length > 1 && err instanceof HttpError && err.fieldErrors) fail({ people: at + Object.values(err.fieldErrors)[0] });
      throw err;
    }
    if (!person.track) fail({ track: "Choose hosts, venues, sponsors or funding." });
    if (!person.name && !person.org && !person.email) fail({ people: `${at}Enter a name, business or email.` });
    return person;
  });
  const stopped = await stoppedAmong(db, rows.map((row) => row.email));
  const allowed = rows.filter((row) => !row.email || !stopped.has(row.email));
  if (rows.length === 1 && allowed.length === 0) throw new HttpError(409, STOPPED, { email: STOPPED });
  const added = await db.query<SalesPerson>(
    `insert into private.sales_people (name, org, email, link, track, email_source, notes, created_by)
     select coalesce(p.name, ''), coalesce(p.org, ''), coalesce(p.email, ''), coalesce(p.link, ''), p.track,
            coalesce(p."emailSource", ''), coalesce(p.notes, ''), $2
       from jsonb_to_recordset($1::text::jsonb) as p(name text, org text, email text, link text, track text, "emailSource" text, notes text)
     on conflict (email) where email <> '' do nothing
     returning ${PERSON_COLUMNS}`,
    [JSON.stringify(allowed), admin.userId],
  );
  return createdPrivate({ people: added.map(toIso), skipped: allowed.length - added.length, stopped: rows.length - allowed.length });
};

/** PATCH /api/admin/sales/people/[personId] — changes only the fields sent. 404; 409 when another person has the email. */
export const adminUpdateSalesPerson: Handler<{ personId: string }> = async (req, { personId }, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const person = parsePerson(await readJson(req));
  const before = await readPerson(db, personId);
  if (person.email !== before.email && (await stoppedAmong(db, [person.email])).size > 0) throw new HttpError(409, STOPPED, { email: STOPPED });
  const fields = Object.keys(person) as (keyof SalesPersonInput)[];
  if (fields.length > 0) {
    try {
      await db.query(
        `update private.sales_people set ${fields.map((field, i) => `${COLUMNS[field]} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1`,
        [personId, ...fields.map((field) => person[field])],
      );
    } catch (err) {
      if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw new HttpError(409, EMAIL_TAKEN, { email: EMAIL_TAKEN });
      if (pgErrorCode(err) === PG_CHECK_VIOLATION && pgConstraint(err) === "sales_people_named") fail({ org: "Enter a name, business or email." });
      throw err;
    }
  }
  return okPrivate(await readPerson(db, personId));
};

/**
 * DELETE /api/admin/sales/people/[personId] — the person and everything logged
 * about them (private.delete_sales_person). Already gone is fine. Only a hash
 * of their address stays: enough not to offer them again, or let them be added
 * again if they asked us to stop. Before the migration nothing can be kept, so
 * someone who asked us to stop isn't deleted: 503.
 */
export const adminDeleteSalesPerson: Handler<{ personId: string }> = async (req, { personId }, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  if (!isUuid(personId)) return noContentPrivate();
  try {
    await db.query(`select private.delete_sales_person($1)`, [personId]);
  } catch (err) {
    if (!(await salesPrivacyMissing(db, err))) throw err;
    await db.query(
      `with gone as (delete from private.sales_people where id = $1 and not do_not_contact returning email)
       update private.sales_found f set state = 'done', email = '', name = '', org = '', track = null, summary = ''
         from gone where gone.email <> '' and f.email = gone.email`,
      [personId],
    );
    const [kept] = await db.query(`select 1 from private.sales_people where id = $1`, [personId]);
    if (kept) throw new HttpError(503, "Someone who asked us to stop can’t be deleted until the database is updated.");
  }
  return noContentPrivate();
};

/**
 * POST /api/admin/sales/people/[personId]/log {kind, note?} — what happened.
 * Contacting someone, or hearing from them, moves them on (never back) and
 * clears the date set for it, in one statement. 409 for contacting someone
 * marked do not contact.
 */
export const adminLogSales: Handler<{ personId: string }> = async (req, { personId }, { db, verifyAccessToken }) => {
  const admin = await requireAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const kind = SALES_LOG_KINDS.find((value): value is SalesLogKind => value === body.kind);
  if (!kind) fail({ kind: "Choose what happened." });
  const note = body.note === undefined ? "" : typeof body.note === "string" && !body.note.includes("\0") ? body.note.trim() : null;
  if (note === null) fail({ note: "Enter text." });
  if ([...note].length > 1000) fail({ note: "Must be 1000 characters or fewer." });
  if (kind === "note" && !note) fail({ note: "Write a note." });
  const before = await readPerson(db, personId);
  if (before.doNotContact && kind !== "reply" && kind !== "note") throw new HttpError(409, "They asked us not to contact them.");
  if (kind === "email" || kind === "reply") {
    // Gmail got there first: the same email isn't counted twice.
    const [read] = await db.query<SalesLogEntry>(
      `update private.sales_log set note = case when $3 <> '' then $3 else note end, unsorted = unsorted and $3 = ''
        where id = (select id from private.sales_log
                     where person_id = $1 and kind = $2 and mail_key is not null and not removed and created_at > now() - interval '12 hours'
                     order by created_at desc limit 1)
       returning ${LOG_COLUMNS}`,
      [personId, kind, note],
    );
    if (read) return createdPrivate({ entry: toIso(read), person: before });
  }
  const [row] = await db.query<SalesLogEntry>(
    `with moved as (
       update private.sales_people
          set stage = case
                when $2 in ('reply', 'meeting') and stage in ('todo', 'contacted') then 'talking'
                when $2 in ('email', 'call', 'message') and stage = 'todo' then 'contacted'
                else stage end,
              next_date = case when $2 = 'note' then next_date end,
              next_step = case when $2 = 'note' then next_step else '' end,
              updated_at = now()
        where id = $1
       returning id
     )
     insert into private.sales_log (person_id, kind, note, created_by)
     select id, $2, $3, $4 from moved
     returning ${LOG_COLUMNS}`,
    [personId, kind, note, admin.userId],
  );
  if (!row) throw new HttpError(404, NOT_FOUND);
  return createdPrivate({ entry: toIso(row), person: await readPerson(db, personId) });
};

/** DELETE /api/admin/sales/log/[entryId] — something logged by mistake. The person's stage stays. One read from Gmail is hidden, or it would come back. */
export const adminDeleteSalesLog: Handler<{ entryId: string }> = async (req, { entryId }, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  if (isUuid(entryId)) {
    await db.query(
      `with hidden as (update private.sales_log set removed = true, note = '', unsorted = false where id = $1 and mail_key is not null)
       delete from private.sales_log where id = $1 and mail_key is null`,
      [entryId],
    );
  }
  return noContentPrivate();
};

/** PATCH /api/admin/sales/targets {host?, venue?, sponsor?, funding?} — new people to contact a day, 0 to 99 each. Tracks left out keep theirs; answers with all of them. */
export const adminSetSalesTargets: Handler = async (req, _params, { db, verifyAccessToken }) => {
  await requireAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const errors: Record<string, string> = {};
  const given = SALES_TRACKS.filter((track) => body[track] !== undefined);
  for (const track of given) {
    const value = body[track];
    if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 99) errors[track] = "Enter a whole number from 0 to 99.";
  }
  if (Object.keys(errors).length > 0) fail(errors);
  if (given.length > 0) {
    await db.query(
      `insert into private.sales_targets (track, per_day) select * from unnest($1::text[], $2::int[])
       on conflict (track) do update set per_day = excluded.per_day`,
      [given, given.map((track) => body[track])],
    );
  }
  return okPrivate(await readTargets(db));
};
