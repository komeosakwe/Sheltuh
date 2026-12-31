import { MAX_SALES_EMAILS, SALES_EMAIL_LABEL_MAX, type SalesCard, type SalesAddress } from "@/lib/sales";
import { requireSalesOrAdmin } from "../auth";
import { PG_CHECK_VIOLATION, PG_UNIQUE_VIOLATION, pgConstraint, pgErrorCode } from "../db";
import { isPlainEmailAddress } from "../email-address";
import { createdPrivate, HttpError, okPrivate, readJson } from "../http";
import { isUuid } from "../pagination";
import type { Handler } from "../route";
import { salesEmailsReady } from "../sales-emails";
import { withSalesPipeline } from "../sales-pipeline";
import { stoppedField } from "../sales-privacy";
import { fail } from "../validation";
import { NOT_FOUND, salesCard } from "./sales-board";
import { DO_NOT_CONTACT, EMAIL_TAKEN, mayGiveAddress } from "./sales";

/**
 * Someone's other addresses (docs/architecture.md, "Sales tracker", "More than
 * one address"): each with a short name for who it reaches and where it was
 * found. Their main one stays `sales_people.email`, changed with the rest of
 * them (./sales.ts). Admins and the sales role; a new address on someone is an
 * admin's to give, or whoever added them (403, mayGiveAddress). Every answer is the person as they are now,
 * `private, no-store`; addresses are never logged. One address is one
 * person's, main or not, however it's written (409); one that asked us to stop
 * can't be given to anyone who may be contacted (409). 503 until
 * 20261231000060_sales_named_emails.sql is applied.
 */
const EMAIL_GONE = "That email isn’t theirs any more.";
const MOST = `Someone can have up to ${MAX_SALES_EMAILS} other emails.`;

type EmailInput = Partial<Pick<SalesAddress, "email" | "label" | "emailSource">>;

function text(body: Record<string, unknown>, field: string, max: number, errors: Record<string, string>): string | undefined {
  const value = body[field];
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.includes("\0")) errors[field] = "Enter text.";
  else if ([...value.trim()].length > max) errors[field] = `Must be ${max} characters or fewer.`;
  else return value.trim();
  return undefined;
}

/** The fields a body sets, checked. */
function parseEmail(body: Record<string, unknown>): EmailInput {
  const errors: Record<string, string> = {};
  const input: EmailInput = {};
  if (body.email !== undefined) {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (!email || !isPlainEmailAddress(email) || email.length > 320) errors.email = "Enter a valid email address.";
    else input.email = email;
  }
  const label = text(body, "label", SALES_EMAIL_LABEL_MAX, errors);
  if (label !== undefined) input.label = label;
  const source = text(body, "emailSource", 500, errors);
  if (source !== undefined) input.emailSource = source;
  if (Object.keys(errors).length > 0) fail(errors);
  return input;
}

/** What the database refused, as the page says it. */
function refused(err: unknown): never {
  if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) throw new HttpError(409, EMAIL_TAKEN, { email: EMAIL_TAKEN });
  if (stoppedField(err)) throw new HttpError(409, DO_NOT_CONTACT, { email: DO_NOT_CONTACT });
  if (pgErrorCode(err) === PG_CHECK_VIOLATION) {
    const broken = pgConstraint(err);
    if (broken === "sales_people_main_email") fail({ email: "Add their main email first." });
    if (broken === "sales_person_emails_most") fail({ email: MOST });
    if (broken === "sales_people_do_not_contact") throw new HttpError(409, DO_NOT_CONTACT);
  }
  throw err;
}

/** The person, 404 when they're gone, 503 before the migration. */
async function personFor(db: Parameters<typeof salesCard>[0], personId: string): Promise<SalesCard> {
  const person = await salesCard(db, personId);
  if (!(await salesEmailsReady(db))) throw new HttpError(503, "Other emails and their names can’t be saved until the database is updated.");
  return person;
}

/** POST /api/admin/sales/people/[personId]/emails {email, label?, emailSource?} — adds another address, last. 201 with the person. 400 without a main one, or with the most. 404; 409. */
export const adminAddSalesEmail: Handler<{ personId: string }> = withSalesPipeline(async (req, { personId }, { db, verifyAccessToken }) => {
  const caller = await requireSalesOrAdmin(req, verifyAccessToken);
  const input = parseEmail(await readJson(req));
  if (!input.email) fail({ email: "Enter a valid email address." });
  const person = await personFor(db, personId);
  await mayGiveAddress(db, caller, person.id);
  if (!person.email) fail({ email: "Add their main email first." });
  if (person.emails.length >= MAX_SALES_EMAILS) fail({ email: MOST });
  const [row] = await db
    .query<{ id: string | null }>(`select private.add_sales_email($1, $2, $3, $4) as id`, [person.id, input.email, input.label ?? "", input.emailSource ?? ""])
    .catch(refused);
  if (!row?.id) throw new HttpError(404, NOT_FOUND);
  return createdPrivate(await salesCard(db, person.id));
});

/**
 * PATCH /api/admin/sales/people/[personId]/emails/[emailId] — {email?, label?,
 * emailSource?} changes it; {main: true} swaps it with their main address,
 * names and all, and isn't for someone marked do not contact (409). With the
 * person. 404 when either is gone; 409.
 */
export const adminUpdateSalesEmail: Handler<{ personId: string; emailId: string }> = withSalesPipeline(async (req, { personId, emailId }, { db, verifyAccessToken }) => {
  const caller = await requireSalesOrAdmin(req, verifyAccessToken);
  const body = await readJson(req);
  if (body.main !== undefined && body.main !== true) fail({ main: "Send main: true." });
  const input = body.main ? {} : parseEmail(body);
  const person = await personFor(db, personId);
  const current = isUuid(emailId) ? person.emails.find(({ id }) => id === emailId.toLowerCase()) : undefined;
  if (!current) throw new HttpError(404, EMAIL_GONE);
  // Making one main, its name or where it was found adds no address.
  if (input.email && input.email !== current.email) await mayGiveAddress(db, caller, person.id);
  if (body.main) {
    if (person.doNotContact) throw new HttpError(409, DO_NOT_CONTACT);
    const [row] = await db.query<{ done: boolean }>(`select private.make_sales_email_main($1, $2) as done`, [person.id, emailId]).catch(refused);
    if (!row?.done) throw new HttpError(404, EMAIL_GONE);
    return okPrivate(await salesCard(db, person.id));
  }
  const rows = await db
    .query(
      `update private.sales_person_emails
          set email = coalesce($3, email), label = coalesce($4, label), email_source = coalesce($5, email_source)
        where id = $1 and person_id = $2 returning id`,
      [emailId, person.id, input.email ?? null, input.label ?? null, input.emailSource ?? null],
    )
    .catch(refused);
  if (rows.length === 0) throw new HttpError(404, EMAIL_GONE);
  return okPrivate(await salesCard(db, person.id));
});

/** DELETE /api/admin/sales/people/[personId]/emails/[emailId] — removes it. Already gone is fine. With the person; 404 when they're gone. For someone marked do not contact it's remembered as an address that asked us to stop. */
export const adminDeleteSalesEmail: Handler<{ personId: string; emailId: string }> = withSalesPipeline(async (req, { personId, emailId }, { db, verifyAccessToken }) => {
  await requireSalesOrAdmin(req, verifyAccessToken);
  const person = await personFor(db, personId);
  if (isUuid(emailId)) await db.query(`delete from private.sales_person_emails where id = $1 and person_id = $2`, [emailId, person.id]);
  return okPrivate(await salesCard(db, person.id));
});
