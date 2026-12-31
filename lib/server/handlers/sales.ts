import {
  canScheduleEmail,
  columnIndex,
  EMAIL_STEP,
  MAX_PASTED_PEOPLE,
  SALES_CLOSE_REASONS,
  SALES_EMAIL_LABEL_MAX,
  SALES_LOG_KINDS,
  SALES_SOURCES,
  SALES_STAGES,
  SALES_STEPS,
  SALES_TRACKS,
  salesDay,
  type SalesBoard,
  type SalesCard,
  type SalesLogEntry,
  type SalesLogKind,
  type SalesPerson,
  type SalesPersonInput,
} from "@/lib/sales";
import { ALL_EVENT_CATEGORIES } from "@/lib/types";
import { requireSalesOrAdmin, type Caller } from "../auth";
import { PG_CHECK_VIOLATION, PG_UNIQUE_VIOLATION, pgConstraint, pgErrorCode, type Db } from "../db";
import { isPlainEmailAddress } from "../email-address";
import { createdPrivate, HttpError, noContentPrivate, okPrivate, readJson } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { deleteSalesPerson } from "../sales-history";
import { withSalesPipeline } from "../sales-pipeline";
import { salesPrivacyMissing, STOPPED, stoppedField } from "../sales-privacy";
import { fail } from "../validation";
import { BOARD_NOTES, isSalesTeam, LOG_COLUMNS, PERSON_COLUMNS, salesCard, salesCards, salesTargets, toIso } from "./sales-board";
import { salesMailStatus } from "./sales-mail";

/**
 * The sales tracker (docs/architecture.md, "Sales tracker"): admins only, and
 * shared between them. Nothing here emails anyone. Every response is
 * `private, no-store`; people's details are never logged.
 */
export const EMAIL_TAKEN = "Someone with this email is already in sales.";
const CANT_REMEMBER = "Someone who asked us to stop can’t be deleted until the database is updated.";

/** Someone with other addresses keeps a main one (private.sales_people_address_free). */
const MAIN_NEEDED = "Make one of their other emails the main one first, or remove them.";

const CHANGED = "Someone else changed this person. Look again before you save.";
/** A linked account shows its ticket sales (salesCards, ./sales-board.ts): only an admin links one, as only an admin can search organisers. */
const ADMIN_LINKS = "Only an admin can link someone to an organiser account.";
export const DO_NOT_CONTACT = "They asked us not to contact them.";

/**
 * Gmail reads someone's addresses in a mailbox by who added them (searchedIn,
 * ../sales-sync.ts): a sales account giving an admin's person a new address
 * would have an admin's mailbox read for it.
 */
export const NOT_YOUR_PERSON = "Only an admin, or whoever added this person, can give them a new email address.";

/**
 * Deleting someone, and taking their do not contact mark off, can't be taken
 * back by whoever comes next: someone with only the sales role does either
 * only to people it added. An admin, to anyone. Marking them is anyone's: a
 * request to stop is honoured whoever hears it (Spam Act).
 */
export const NOT_YOURS_TO_DELETE = "Only an admin, or whoever added this person, can delete them.";
export const NOT_YOURS_TO_UNMARK = "Only an admin, or whoever added this person, can take off do not contact.";

/** Refuses (403) a new address on this person from someone else with only the sales role. */
export async function mayGiveAddress(db: Db, caller: Caller, personId: string): Promise<void> {
  if (caller.isAdmin) return;
  const [theirs] = await db.query(`select 1 from private.sales_people where id = $1 and created_by = $2`, [personId, caller.userId]);
  if (!theirs) throw new HttpError(403, NOT_YOUR_PERSON, { email: NOT_YOUR_PERSON });
}

const TEXT_FIELDS = { name: 200, org: 200, link: 500, nextStep: 200, emailSource: 500, emailLabel: SALES_EMAIL_LABEL_MAX, notes: 5000, phone: 50, closeNote: 200, eventName: 200, eventLink: 500 } as const;
/** The values each of these can have, and what to say to any other. */
const CHOICES = {
  track: [SALES_TRACKS, "Choose hosts, venues, sponsors or funding."],
  stage: [SALES_STAGES, "Choose a stage."],
  step: [SALES_STEPS, "Choose a stage."],
  closeReason: [SALES_CLOSE_REASONS, "Choose a reason."],
  source: [SALES_SOURCES, "Choose how you found them."],
  eventType: [["", ...ALL_EVENT_CATEGORIES.map(({ value }) => value)], "Choose a type of event."],
} as const satisfies Partial<Record<keyof SalesPersonInput, readonly [readonly string[], string]>>;
const DAY_FIELDS = ["nextDate", "askAgainOn", "deadline", "eventOn"] as const;
/** Whole numbers from 0 to this, or null. Money is in cents. */
const NUMBER_FIELDS = {
  expectedTickets: [1_000_000, "Enter a whole number up to 1,000,000."],
  ticketPriceCents: [10_000_000, "Enter a price from A$0 to A$100,000."],
  valueCents: [2_000_000_000, "Enter an amount from A$0 to A$20,000,000."],
} as const;
const ID_FIELDS = { ownerId: "Choose someone on the sales team.", organiserId: "Choose an approved organiser." } as const;

/** Each field's column, and its type when it isn't text. */
const COLUMNS: Record<keyof SalesPersonInput, readonly [column: string, type?: string]> = {
  name: ["name"],
  org: ["org"],
  email: ["email"],
  link: ["link"],
  track: ["track"],
  stage: ["stage"],
  nextStep: ["next_step"],
  nextDate: ["next_date", "date"],
  emailSource: ["email_source"],
  emailLabel: ["email_label"],
  notes: ["notes"],
  doNotContact: ["do_not_contact", "boolean"],
  step: ["step"],
  closeReason: ["close_reason"],
  closeNote: ["close_note"],
  askAgainOn: ["ask_again_on", "date"],
  phone: ["phone"],
  ownerId: ["owner_id", "uuid"],
  source: ["source"],
  eventType: ["event_type", "public.event_category"],
  eventMonth: ["event_month"],
  expectedTickets: ["expected_tickets", "integer"],
  ticketPriceCents: ["ticket_price_cents", "integer"],
  valueCents: ["value_cents", "integer"],
  deadline: ["deadline", "date"],
  organiserId: ["organiser_id", "uuid"],
  eventOn: ["event_on", "date"],
  eventName: ["event_name"],
  eventLink: ["event_link"],
};
const FIELDS = Object.keys(COLUMNS) as (keyof SalesPersonInput)[];
/** Sent as text whatever it is, so both drivers read it alike. "" and null are both no type of event. */
const param = (field: keyof SalesPersonInput, n: number) => {
  const type = COLUMNS[field][1];
  return type ? `nullif($${n}::text, '')::${type}` : `$${n}::text`;
};
const asText = (value: SalesPersonInput[keyof SalesPersonInput] | undefined) => (value === null || value === undefined ? null : String(value));

/**
 * Gmail compares an email's time with `updated_at` to tell whether we've done
 * something since: only what an email could undo moves it. Any other change
 * would hide a reply that hasn't been read yet.
 */
const TIMED_FIELDS: ReadonlySet<keyof SalesPersonInput> = new Set(["stage", "step", "closeReason", "closeNote", "askAgainOn", "nextStep", "nextDate", "email"]);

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
  const set = <K extends keyof SalesPersonInput>(field: K, value: SalesPersonInput[K]) => {
    person[field] = value;
  };
  for (const field of Object.keys(CHOICES) as (keyof typeof CHOICES)[]) {
    if (body[field] === undefined) continue;
    const [values, message] = CHOICES[field];
    const value = (values as readonly string[]).find((choice) => choice === body[field]);
    if (value === undefined) errors[field] = message;
    else set(field, value as SalesPersonInput[typeof field]);
  }
  for (const field of DAY_FIELDS) {
    const value = body[field];
    if (value === undefined) continue;
    if (value === null || value === "") person[field] = null;
    else if (typeof value === "string" && isRealDay(value)) person[field] = value;
    else errors[field] = "Choose a date.";
  }
  for (const field of Object.keys(NUMBER_FIELDS) as (keyof typeof NUMBER_FIELDS)[]) {
    const value = body[field];
    if (value === undefined) continue;
    const [max, message] = NUMBER_FIELDS[field];
    if (value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max)) person[field] = value;
    else errors[field] = message;
  }
  for (const field of Object.keys(ID_FIELDS) as (keyof typeof ID_FIELDS)[]) {
    const value = body[field];
    if (value === undefined) continue;
    if (value === null) person[field] = null;
    else if (typeof value === "string" && isUuid(value)) person[field] = value.toLowerCase();
    else errors[field] = ID_FIELDS[field];
  }
  if (body.eventMonth !== undefined) {
    if (typeof body.eventMonth === "string" && /^(\d{4}-(0[1-9]|1[0-2]))?$/.test(body.eventMonth)) person.eventMonth = body.eventMonth;
    else errors.eventMonth = "Choose a month.";
  }
  if (body.doNotContact !== undefined) {
    if (typeof body.doNotContact === "boolean") person.doNotContact = body.doNotContact;
    else errors.doNotContact = "Choose yes or no.";
  }
  if (Object.keys(errors).length > 0) fail(errors);
  return person;
}

/** What the fields being changed showed on the caller's screen, as they were sent: stored text is compared exactly. */
function parseWas(value: unknown): Partial<SalesPersonInput> {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail({ was: "Load this person again." });
  const sent = value as Record<string, unknown>;
  const was = parsePerson(sent);
  return Object.fromEntries(Object.entries(was).map(([field, parsed]) => [field, typeof parsed === "string" ? sent[field] : parsed]));
}

/** Which of these addresses belong to someone who asked us to stop and was then deleted. */
async function stoppedAmong(db: Db, emails: (string | undefined)[]): Promise<ReadonlySet<string>> {
  const rows = await db.query<{ email: string }>(
    `select e.email from unnest($1::text[]) as e(email)
       join private.sales_found f on f.address_hash = private.sales_address_hash(e.email)
      where f.stopped`,
    [emails.filter(Boolean)],
  );
  return new Set(rows.map((row) => row.email));
}

/**
 * GET /api/admin/sales — what the page before the pipeline loads: everyone,
 * everything logged, the daily targets, and the Gmail link when it's on. Kept
 * only for tabs open on it during the deploy; it can go in the release after.
 */
export const adminGetSales: Handler = withSalesPipeline(async (req, _params, deps) => {
  const { db } = deps;
  const caller = await requireSalesOrAdmin(req, deps.verifyAccessToken);
  const [people, log, targets, mail] = await Promise.all([
    db.query<SalesPerson>(`select ${PERSON_COLUMNS} from private.sales_people order by created_at, id`),
    db.query<SalesLogEntry>(`select ${LOG_COLUMNS} from private.sales_log where not removed order by created_at, id`),
    salesTargets(db),
    salesMailStatus(deps, caller),
  ]);
  const board: SalesBoard = {
    people: people.map(toIso),
    log: log.map(toIso),
    targets,
    mail,
  };
  return okPrivate(board);
});

/**
 * POST /api/admin/sales/people {people: [...]} — adds 1 to 300 people, all or
 * none. Anyone whose email is already there, however it's written, is left as
 * they are and counted in `skipped`. 400 with the first problem, naming its line. Someone who asked us
 * to stop and was then deleted isn't added: 409 on their own, left out of a
 * list and counted in `stopped`. They belong to whoever adds them.
 */
export const adminAddSalesPeople: Handler = withSalesPipeline(async (req, _params, { db, verifyAccessToken }) => {
  const admin = await requireSalesOrAdmin(req, verifyAccessToken);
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
  const add = async (again: boolean): Promise<{ allowed: number; added: { id: string }[] }> => {
    const stopped = await stoppedAmong(db, rows.map((row) => row.email));
    const allowed = rows.filter((row) => !row.email || !stopped.has(row.email));
    if (rows.length === 1 && allowed.length === 0) throw new HttpError(409, STOPPED, { email: STOPPED });
    try {
      // Only named when it's given: the column comes with 20261231000060_sales_named_emails.sql.
      const named = allowed.some((row) => row.emailLabel);
      // Someone at an address that's another person's other one is skipped too (private.sales_people_address_free).
      const added = await db.query<{ id: string }>(
        `insert into private.sales_people (name, org, email, link, track, email_source, notes, source, created_by${named ? ", email_label" : ""})
         select coalesce(p.name, ''), coalesce(p.org, ''), coalesce(p.email, ''), coalesce(p.link, ''), p.track,
                coalesce(p."emailSource", ''), coalesce(p.notes, ''), coalesce(p.source, ''), $2${named ? `, case when coalesce(p.email, '') <> '' then coalesce(p."emailLabel", '') else '' end` : ""}
           from jsonb_to_recordset($1::text::jsonb) as p(name text, org text, email text, link text, track text, "emailSource" text, notes text, source text, "emailLabel" text)
         on conflict do nothing
         returning id`,
        [JSON.stringify(allowed), admin.userId],
      );
      return { allowed: allowed.length, added };
    } catch (err) {
      if (!stoppedField(err)) throw err;
      // One of them was deleted since they were looked up: they're found now.
      if (again) return add(false);
      throw new HttpError(409, STOPPED);
    }
  };
  const { allowed, added } = await add(true);
  const people = await salesCards(db, added.map((row) => row.id));
  return createdPrivate({ people, skipped: allowed - added.length, stopped: rows.length - allowed });
});

/**
 * What else has to change, or be checked, given who they are now. Closing
 * takes a reason, "not now" a day to ask again and "other" a note, and clears
 * the reminder. An email is only scheduled (EMAIL_STEP) for someone with an
 * address who isn't closed or marked do not contact.
 */
function completeChanges(before: SalesCard, given: Partial<SalesPersonInput>): Partial<SalesPersonInput> {
  const changes = { ...given };
  const after = { ...before, ...changes };
  if (changes.step && (after.stage !== "talking" || columnIndex(after.track, changes.step) < 0)) fail({ step: "Choose a stage." });
  const scheduling = (changes.nextDate !== undefined || changes.nextStep !== undefined) && after.nextDate !== null && after.nextStep === EMAIL_STEP;
  if (scheduling && !canScheduleEmail(after)) fail({ nextDate: after.doNotContact ? DO_NOT_CONTACT : "Only someone open with an email can have one scheduled." });

  const closing = (["closeReason", "closeNote", "askAgainOn"] as const).some((field) => changes[field] !== undefined && changes[field] !== before[field]);
  if (after.stage !== "closed") {
    if (closing && (changes.closeReason || changes.closeNote || changes.askAgainOn)) fail({ stage: "Only someone closed has a reason." });
    return changes;
  }
  const justClosed = before.stage !== "closed";
  if (!justClosed && !closing) return changes;
  if (!after.closeReason) fail({ closeReason: "Choose a reason." });
  if (after.closeReason !== before.closeReason) changes.closeNote ??= "";
  if (after.closeReason !== "not_now") changes.askAgainOn = null;
  else if (!after.askAgainOn || (after.askAgainOn !== before.askAgainOn && after.askAgainOn <= salesDay(Date.now()))) {
    fail({ askAgainOn: "Choose a date after today." });
  }
  if (after.closeReason === "other" && !(changes.closeNote ?? after.closeNote)) fail({ closeNote: "Say what happened." });
  return justClosed ? { ...changes, nextStep: "", nextDate: null } : changes;
}

/**
 * PATCH /api/admin/sales/people/[personId] {...fields, was?} — changes only the
 * fields sent. `was` is what they showed on the caller's screen: if any has
 * changed since, nothing is saved (409, code `person_changed`), unless it
 * already says what was asked for. Someone marked do not contact is only
 * unmarked by a caller whose screen showed the mark (`was.doNotContact`): the
 * same 409. So are notes longer than the board has (BOARD_NOTES), without
 * `was.notes`. 404; 409 when another person has that inbox, or when the email or
 * phone is one that asked us to stop and they'd no longer be marked so. The old
 * email and phone of someone marked, before or by this change, are remembered
 * as stopped. The database sees to all of these as it saves. An owner must be
 * on the sales team (an admin or the sales role) and a linked organiser approved.
 * Only an admin links an organiser account (403), and only an admin or whoever
 * added them gives them a new main address (403; clearing it is anyone's), or
 * takes their do not contact mark off (403; marking is anyone's).
 */
export const adminUpdateSalesPerson: Handler<{ personId: string }> = withSalesPipeline(async (req, { personId }, { db, verifyAccessToken }) => {
  const admin = await requireSalesOrAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const given = parsePerson(body);
  const was = parseWas(body.was);
  const before = await salesCard(db, personId);
  const changed = () => new HttpError(409, CHANGED, undefined, { code: "person_changed" });
  const saved = (person: SalesCard) => FIELDS.every((field) => given[field] === undefined || given[field] === person[field]);
  if (FIELDS.some((field) => was[field] !== undefined && was[field] !== before[field])) {
    // A save whose answer got lost, sent again.
    if (saved(before)) return okPrivate(before);
    throw changed();
  }
  const changes = completeChanges(before, given);
  const unmarksUnseen = changes.doNotContact === false && was.doNotContact === undefined;
  if (unmarksUnseen && before.doNotContact) throw changed();
  // Nor long notes replaced by a caller who may only have had the start of them.
  const notesUnseen = changes.notes !== undefined && was.notes === undefined;
  if (notesUnseen && changes.notes !== before.notes && [...before.notes].length > BOARD_NOTES) throw changed();
  if (changes.ownerId && changes.ownerId !== before.ownerId && !(await isSalesTeam(db, changes.ownerId))) fail({ ownerId: ID_FIELDS.ownerId });
  if (changes.email && changes.email !== before.email) await mayGiveAddress(db, admin, before.id);
  // created_by is never changed, only cleared when that account is deleted: what was read is still so.
  if (changes.doNotContact === false && before.doNotContact && !admin.isAdmin && before.createdBy !== admin.userId) {
    throw new HttpError(403, NOT_YOURS_TO_UNMARK, { doNotContact: NOT_YOURS_TO_UNMARK });
  }
  if (changes.organiserId && changes.organiserId !== before.organiserId) {
    if (!admin.isAdmin) throw new HttpError(403, ADMIN_LINKS, { organiserId: ADMIN_LINKS });
    const approved = await db.query(`select 1 from public.organisers where id = $1 and status = 'approved'`, [changes.organiserId]);
    if (approved.length === 0) fail({ organiserId: ID_FIELDS.organiserId });
  }

  const fields = FIELDS.filter((field) => changes[field] !== undefined);
  if (fields.length === 0) return okPrivate(before);
  const seen = FIELDS.filter((field) => was[field] !== undefined);
  const timed = fields.flatMap((field, i) => (TIMED_FIELDS.has(field) ? [`${COLUMNS[field][0]} is distinct from ${param(field, i + 3)}`] : []));
  try {
    const rows = await db.query(
      `update private.sales_people
          set ${fields.map((field, i) => `${COLUMNS[field][0]} = ${param(field, i + 3)}`).join(", ")}, moved_by = $2::uuid
              ${timed.length > 0 ? `, updated_at = case when ${timed.join(" or ")} then now() else updated_at end` : ""}
        where id = $1 ${seen.map((field, i) => `and ${COLUMNS[field][0]} is not distinct from ${param(field, fields.length + i + 3)}`).join(" ")}
              ${unmarksUnseen ? "and not do_not_contact" : ""}
              ${notesUnseen ? `and (char_length(notes) <= ${BOARD_NOTES} or notes = ${param("notes", fields.indexOf("notes") + 3)})` : ""}
       returning id`,
      [before.id, admin.userId, ...fields.map((field) => asText(changes[field])), ...seen.map((field) => asText(was[field]))],
    );
    const now = await salesCard(db, personId);
    // Changed between reading and saving. (Gone is the 404 above.)
    if (rows.length === 0 && !saved(now)) throw changed();
    return okPrivate(now);
  } catch (err) {
    if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw new HttpError(409, EMAIL_TAKEN, { email: EMAIL_TAKEN });
    const stopped = stoppedField(err);
    if (stopped) throw new HttpError(409, DO_NOT_CONTACT, { [stopped]: DO_NOT_CONTACT });
    if (pgErrorCode(err) === PG_CHECK_VIOLATION) {
      const broken = pgConstraint(err);
      if (broken === "sales_people_named") fail({ org: "Enter a name, business or email." });
      if (broken === "sales_people_main_email") fail({ email: MAIN_NEEDED });
      // It added up when it was checked, so they've changed since.
      if (broken === "sales_people_closing_check") throw changed();
    }
    throw err;
  }
});

/**
 * DELETE /api/admin/sales/people/[personId] — the person and everything logged
 * about them (private.delete_sales_person). Already gone is fine. Only a hash
 * of their address stays, and of their phone if they asked us to stop: enough
 * not to offer them again, or let either be used again if they asked. Before the migration nothing can be kept, so
 * someone who asked us to stop isn't deleted: 409. Who deleted them is kept
 * (private.sales_people_history), once 20270106000000 is applied. Someone with
 * only the sales role deletes only people it added (403 for anyone else's).
 */
export const adminDeleteSalesPerson: Handler<{ personId: string }> = async (req, { personId }, { db, verifyAccessToken }) => {
  const caller = await requireSalesOrAdmin(req, verifyAccessToken);
  if (!isUuid(personId)) return noContentPrivate();
  if (!caller.isAdmin) {
    // created_by is never changed, only cleared when that account is deleted.
    const [person] = await db.query<{ mine: boolean }>(`select created_by is not distinct from $2::uuid as mine from private.sales_people where id = $1`, [personId, caller.userId]);
    if (person && !person.mine) throw new HttpError(403, NOT_YOURS_TO_DELETE);
  }
  try {
    await deleteSalesPerson(db, personId, caller.userId);
  } catch (err) {
    if (!(await salesPrivacyMissing(db, err))) throw err;
    await db.query(
      `with gone as (delete from private.sales_people where id = $1 and not do_not_contact returning email)
       update private.sales_found f set state = 'done', email = '', name = '', org = '', track = null, summary = ''
         from gone where gone.email <> '' and f.email = gone.email`,
      [personId],
    );
    const [kept] = await db.query(`select 1 from private.sales_people where id = $1`, [personId]);
    if (kept) throw new HttpError(409, CANT_REMEMBER);
  }
  return noContentPrivate();
};

/** The stage someone is in once `$2` has happened: on, never back. */
const STAGE_AFTER = `case
  -- Someone closed who writes back, or meets us, is someone to answer.
  when $2 in ('reply', 'meeting') and stage in ('todo', 'contacted', 'closed') then 'talking'
  when $2 in ('email', 'call', 'message') and stage = 'todo' then 'contacted'
  -- "Not now" lasts until the day they said, as in private.log_sales_mail.
  when $2 in ('email', 'call', 'message') and stage = 'closed' and ask_again_on <= (now() at time zone 'Australia/Melbourne')::date then 'contacted'
  else stage end`;

/**
 * POST /api/admin/sales/people/[personId]/log {kind, note?} — what happened.
 * Contacting someone, or hearing from them, moves them on (never back) and
 * clears the date set for it, in one statement. 409 for contacting someone
 * marked do not contact.
 */
export const adminLogSales: Handler<{ personId: string }> = withSalesPipeline(async (req, { personId }, { db, verifyAccessToken }) => {
  const admin = await requireSalesOrAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  const kind = SALES_LOG_KINDS.find((value): value is SalesLogKind => value === body.kind);
  if (!kind) fail({ kind: "Choose what happened." });
  const note = body.note === undefined ? "" : typeof body.note === "string" && !body.note.includes("\0") ? body.note.trim() : null;
  if (note === null) fail({ note: "Enter text." });
  if ([...note].length > 1000) fail({ note: "Must be 1000 characters or fewer." });
  if (kind === "note" && !note) fail({ note: "Write a note." });
  const before = await salesCard(db, personId);
  // Gmail got there first: the same email isn't counted twice. A reply it read before they were closed isn't this one.
  if (kind === "email" || (kind === "reply" && before.stage !== "closed")) {
    const [read] = await db.query<SalesLogEntry>(
      `update private.sales_log set note = case when $3 <> '' then $3 else note end, unsorted = unsorted and $3 = ''
        where id = (select l.id from private.sales_log l join private.sales_people p on p.id = l.person_id
                     where l.person_id = $1 and l.kind = $2 and l.mail_key is not null and not l.removed and l.created_at > now() - interval '12 hours'
                       and (not p.do_not_contact or $2 = 'reply')
                     order by l.created_at desc limit 1)
       returning ${LOG_COLUMNS}`,
      [before.id, kind, note],
    );
    if (read) return createdPrivate({ entry: toIso(read), person: await salesCard(db, personId) });
  }
  const [row] = await db.query<SalesLogEntry>(
    `with moved as (
       update private.sales_people
          set stage = ${STAGE_AFTER},
              next_date = case when $2 = 'note' then next_date end,
              next_step = case when $2 = 'note' then next_step else '' end,
              updated_at = case when ${STAGE_AFTER} <> stage or ($2 <> 'note' and (next_date is not null or next_step <> '')) then now() else updated_at end,
              moved_by = $4
        where id = $1 and (not do_not_contact or $2 in ('reply', 'note'))
       returning id
     )
     insert into private.sales_log (person_id, kind, note, created_by)
     select id, $2, $3, $4 from moved
     returning ${LOG_COLUMNS}`,
    [before.id, kind, note, admin.userId],
  );
  const person = await salesCard(db, personId);
  if (!row) throw new HttpError(409, DO_NOT_CONTACT);
  return createdPrivate({ entry: toIso(row), person });
});

/** DELETE /api/admin/sales/log/[entryId] — something logged by mistake. The person's stage stays. One read from Gmail is hidden, or it would come back. */
export const adminDeleteSalesLog: Handler<{ entryId: string }> = async (req, { entryId }, { db, verifyAccessToken }) => {
  await requireSalesOrAdmin(req, verifyAccessToken);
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
export const adminSetSalesTargets: Handler = withSalesPipeline(async (req, _params, { db, verifyAccessToken }) => {
  await requireSalesOrAdmin(req, verifyAccessToken);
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
  return okPrivate(await salesTargets(db));
});
