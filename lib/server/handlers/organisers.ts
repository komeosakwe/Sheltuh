import type Stripe from "stripe";
import { featuredVideoKey, parseFeaturedVideoUrl, type FeaturedVideo } from "@/lib/api/featured-video";
import { requireCaller } from "../auth";
import { PG_UNIQUE_VIOLATION, pgErrorCode, type Db } from "../db";
import type { Deps } from "../deps";
import { subjectLine } from "../email";
import { sendOnboardingEmailsSoon, sendReviewEmailsSoon } from "../email-outbox";
import { redactForLog } from "../email-address";
import { created, HttpError, ok, okPrivate, readJson } from "../http";
import { parseMessageText } from "../message-input";
import type { OpsNotice } from "../ops-alert-email";
import { emailOpsNoticeOnce, raiseOpsNotice } from "../ops-notice";
import { checkOrganiserDisplayName } from "../profile-input";
import { parseSocialHandles, SOCIAL_RULES, socialInsertParts } from "../organiser-input";
import { ORGANISER_SELECT, toOrganiser, toOwnOrganiserView } from "../records";
import type { Handler } from "../route";
import { canApplyAsOrganiser, canEditApprovedOrganiser, canResubmitOrganiser } from "../state";
import type { OrganiserRecord } from "../types";
import { fail, optionalUrl, requireCategories, requireEmail, requireString } from "../validation";
import { findOrganiserByOwner, requireApprovedOrganiser } from "./organiser-guard";

/** A column assignment for an organisers update. Column names only ever come from this file and SOCIAL_RULES. */
type Assignment = [column: string, value: unknown];

/** Mirrors the organisers.description check constraint (code points, like char_length). */
const MAX_DESCRIPTION_LENGTH = 2000;

/**
 * The organiser's bio: public once they're approved, so it gets the same
 * cleaning as messages (parseMessageText): no control, invisible or
 * text-direction characters (NUL included: a 400, not a database error),
 * line breaks normalised, no stacked marks. Links are fine in a bio.
 */
function parseDescription(value: unknown, errors: Record<string, string>): string {
  return parseMessageText(value, "description", errors, {
    allowLinks: true,
    label: "Descriptions",
    maxLength: MAX_DESCRIPTION_LENGTH,
  });
}

export const FEATURED_VIDEO_ERROR =
  "Paste a YouTube or Vimeo link: youtube.com/watch?v=…, youtu.be/…, youtube.com/shorts/… or vimeo.com/123456.";

/**
 * `featuredVideoUrl` from a request body: undefined when the field wasn't
 * sent (unchanged), null to remove it (null or blank), otherwise the video it
 * links to. Only the exact YouTube and Vimeo forms in
 * lib/api/featured-video.ts are accepted (400 otherwise); only the provider
 * and id are kept.
 */
export function parseFeaturedVideo(value: unknown, errors: Record<string, string>): FeaturedVideo | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === "string" && value.trim() === "")) return null;
  const video = typeof value === "string" ? parseFeaturedVideoUrl(value) : null;
  if (!video) {
    errors.featuredVideoUrl = FEATURED_VIDEO_ERROR;
    return undefined;
  }
  return video;
}

/**
 * An organiser application's fields (also an admin's platform-managed
 * organiser: lib/server/handlers/admin-authoring.ts). `existing`: the
 * rejected application being resubmitted, if any (its stored website is
 * kept as it is). The name can't contain invisible characters or be one only
 * Sheltüh may use ("Sheltüh Support"); `reservedNames: false` (an admin's
 * platform-managed organiser) lifts the second rule.
 */
export function parseApplication(
  body: Record<string, unknown>,
  existing?: OrganiserRecord,
  options: { reservedNames?: boolean } = {},
) {
  const errors: Record<string, string> = {};
  const displayName = requireString(body.displayName, "displayName", errors, 120);
  checkOrganiserDisplayName(body.displayName, "displayName", errors, { reserved: options.reservedNames !== false });
  const contactEmail = requireEmail(body.contactEmail, "contactEmail", errors);
  const description = parseDescription(body.description, errors);
  const categories = requireCategories(body.categories, "categories", errors);
  const websiteUrl = optionalUrl(body.websiteUrl, "websiteUrl", errors, { current: existing?.websiteUrl });
  const handles = parseSocialHandles(body, errors);
  const featuredVideo = parseFeaturedVideo(body.featuredVideoUrl, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return { displayName, contactEmail, description, categories, websiteUrl: websiteUrl ?? null, handles, featuredVideo };
}

/** The social-handle columns a request sets (absent fields are left as they are). */
function handleAssignments(handles: ReturnType<typeof parseSocialHandles>): Assignment[] {
  return SOCIAL_RULES.filter((rule) => handles[rule.field] !== undefined).map((rule) => [
    rule.column,
    handles[rule.field],
  ]);
}

/** Fields fixed once an organiser is approved: changing them needs a fresh review. */
const REVIEWED_FIELDS = ["displayName", "contactEmail", "categories"] as const;

/**
 * An approved organiser's profile edit. Every field is optional: absent means
 * unchanged; null or blank clears websiteUrl or a handle. displayName,
 * contactEmail and categories may be sent back unchanged (so a client can
 * send the whole record) but not changed.
 */
function parseProfileEdit(body: Record<string, unknown>, current: OrganiserRecord): Assignment[] {
  const errors: Record<string, string> = {};
  const assignments: Assignment[] = [];

  for (const field of REVIEWED_FIELDS) {
    const value = body[field];
    if (value === undefined) continue;
    const unchanged =
      field === "categories"
        ? Array.isArray(value) &&
          JSON.stringify([...value].sort()) === JSON.stringify([...current.categories].sort())
        : typeof value === "string" && value.trim() === current[field];
    if (!unchanged) errors[field] = "This can't be changed once you're approved. Contact us to change it.";
  }

  if (body.description !== undefined) {
    assignments.push(["description", parseDescription(body.description, errors)]);
  }
  if (body.websiteUrl !== undefined) {
    assignments.push([
      "website_url",
      optionalUrl(body.websiteUrl, "websiteUrl", errors, { current: current.websiteUrl }) ?? null,
    ]);
  }
  assignments.push(...handleAssignments(parseSocialHandles(body, errors)));
  // Logged and stored by private.edit_organiser_profile as "provider:id".
  const video = parseFeaturedVideo(body.featuredVideoUrl, errors);
  if (video !== undefined) assignments.push(["featured_video", video ? featuredVideoKey(video) : null]);

  if (Object.keys(errors).length > 0) fail(errors);
  return assignments;
}

/** The `set` items and their parameters, numbered from `$firstParam`. */
function setClause(assignments: Assignment[], firstParam: number): { items: string[]; params: unknown[] } {
  return {
    items: assignments.map(([column], i) => `${column} = $${firstParam + i}`),
    params: assignments.map(([, value]) => value),
  };
}

/**
 * POST /api/organisers/apply. The admins' "organiser to review" email is
 * queued by the database with the application (private.queue_review_email)
 * and sent straight after the response.
 */
export const applyAsOrganiser: Handler = async (req, _params, deps) => {
  const { db } = deps;
  const caller = await requireCaller(req, deps.verifyAccessToken);

  const existing = await findOrganiserByOwner(db, caller.userId);
  if (!canApplyAsOrganiser(existing?.status)) {
    throw new HttpError(
      409,
      existing?.status === "rejected"
        ? "You already have an application on file. Edit and resubmit it instead of applying again."
        : "You already have an application on file.",
    );
  }

  const input = parseApplication(await readJson(req));
  const social = socialInsertParts(input.handles, 7);
  const videoParam = 7 + social.params.length;
  try {
    const [row] = await db.query<{ id: string }>(
      `insert into public.organisers (owner_user_id, display_name, contact_email, description, categories, website_url,
                                      ${social.columns}, featured_video_provider, featured_video_id)
       values ($1, $2, $3, $4, array(select jsonb_array_elements_text($5::text::jsonb))::public.event_category[], $6,
               ${social.placeholders}, $${videoParam}, $${videoParam + 1})
       returning id`,
      [
        caller.userId,
        input.displayName,
        input.contactEmail,
        input.description,
        JSON.stringify(input.categories),
        input.websiteUrl,
        ...social.params,
        input.featuredVideo?.provider ?? null,
        input.featuredVideo?.id ?? null,
      ],
    );
    const [record] = await db.query(`${ORGANISER_SELECT} where o.id = $1`, [row.id]);
    sendReviewEmailsSoon(deps, "organiser_review");
    sendOnboardingEmailsSoon(deps);
    return created(toOwnOrganiserView(toOrganiser(record)));
  } catch (err) {
    // Lost a race with a second tab submitting the same application.
    if (pgErrorCode(err) === PG_UNIQUE_VIOLATION) {
      throw new HttpError(409, "You already have an application on file.");
    }
    throw err;
  }
};

/** GET /api/organisers/me — the caller's own record (contact email, payouts state): `private, no-store`. */
export const getMyOrganiser: Handler = async (req, _params, { db, verifyAccessToken }) => {
  const caller = await requireCaller(req, verifyAccessToken);
  const record = await findOrganiserByOwner(db, caller.userId);
  if (!record) throw new HttpError(404, "No organiser application found.");
  return okPrivate(toOwnOrganiserView(record));
};

/**
 * PATCH /api/organisers/me. What it does depends on the application's status:
 * - rejected: edit and resubmit the whole application (back to pending).
 *   Social handles are optional; ones not sent are kept. The admins' review
 *   email is queued with it, as for a new application.
 * - approved: edit the public profile (description, websiteUrl, social
 *   handles, featuredVideoUrl) without a new review (logged); the status
 *   doesn't change.
 * - pending: 409.
 */
export const resubmitOrganiser: Handler = async (req, _params, deps) => {
  const { db } = deps;
  const caller = await requireCaller(req, deps.verifyAccessToken);

  const existing = await findOrganiserByOwner(db, caller.userId);
  if (!existing) throw new HttpError(404, "No organiser application found.");
  if (canEditApprovedOrganiser(existing.status)) return editApprovedProfile(db, caller.userId, existing, req);
  if (!canResubmitOrganiser(existing.status)) {
    throw new HttpError(
      409,
      "Your application is being reviewed. You can edit it if it's rejected, or your profile once it's approved.",
    );
  }

  const input = parseApplication(await readJson(req), existing);
  // A video left out is kept, like a handle; null or "" removes it.
  const videoAssignments: Assignment[] =
    input.featuredVideo === undefined
      ? []
      : [
          ["featured_video_provider", input.featuredVideo?.provider ?? null],
          ["featured_video_id", input.featuredVideo?.id ?? null],
        ];
  const handles = setClause([...handleAssignments(input.handles), ...videoAssignments], 7);
  const rows = await db.query<{ id: string }>(
    `update public.organisers
     set display_name = $2, contact_email = $3, description = $4, categories = array(select jsonb_array_elements_text($5::text::jsonb))::public.event_category[],
         website_url = $6, ${handles.items.map((item) => `${item}, `).join("")}
         status = 'pending', rejection_reason = null, reviewed_by = null, reviewed_at = null
     where owner_user_id = $1 and status = 'rejected'
     returning id`,
    [
      caller.userId,
      input.displayName,
      input.contactEmail,
      input.description,
      JSON.stringify(input.categories),
      input.websiteUrl,
      ...handles.params,
    ],
  );
  if (rows.length === 0) throw new HttpError(409, "Your application status changed — refresh and try again.");
  sendReviewEmailsSoon(deps, "organiser_review");

  const record = await findOrganiserByOwner(db, caller.userId);
  return ok(toOwnOrganiserView(record!));
};

/**
 * private.edit_organiser_profile, in one step: locks the row, checks it's
 * still approved, writes only the fields sent whose value really changes (so
 * two edits of different fields at once can't undo each other), and appends
 * the old and new values to private.organiser_profile_edits, which admins
 * see on the organiser queue. A no-op edit writes nothing.
 */
async function editApprovedProfile(db: Db, userId: string, existing: OrganiserRecord, req: Request) {
  const assignments = parseProfileEdit(await readJson(req), existing);
  if (assignments.length > 0) {
    const [row] = await db.query<{ result: "updated" | "unchanged" | "not_approved" | "not_found" }>(
      `select private.edit_organiser_profile($1, $2::text::jsonb) as result`,
      [userId, JSON.stringify(Object.fromEntries(assignments))],
    );
    if (row.result === "not_found") throw new HttpError(404, "No organiser application found.");
    if (row.result === "not_approved") {
      throw new HttpError(409, "Your organiser status changed — refresh and try again.");
    }
  }
  const record = await findOrganiserByOwner(db, userId);
  return ok(toOwnOrganiserView(record!));
}

/**
 * POST /api/organisers/me/connect/onboard — creates (or reuses) the
 * organiser's Stripe Connect Express account and returns a fresh onboarding
 * link. Stripe collects identity and bank details directly; Sheltüh never
 * sees them. A new account is saved only onto an organiser that still has
 * none: when another request saved one first (a double click), or the
 * organiser was deleted meanwhile (its owner deleted their account), this
 * request's account is deleted in Stripe (best-effort) and it answers 409,
 * or 404 for an organiser that's gone.
 */
/**
 * Stripe refused to start onboarding (e.g. the platform's Connect profile
 * isn't finished, or a field it was sent is invalid). Its message names the
 * fix, so pass it on (capped) instead of a bare "Something went wrong";
 * anything that isn't a Stripe API error still becomes a 500.
 */
function stripeOnboardingError(err: unknown): never {
  const e = err as { type?: unknown; message?: unknown } | null;
  if (e && typeof e.type === "string" && e.type.startsWith("Stripe") && typeof e.message === "string") {
    console.error("Stripe Connect onboarding refused:", redactForLog(e.message));
    throw new HttpError(502, `Stripe couldn't start payouts setup: ${e.message.slice(0, 300)}`);
  }
  throw err;
}

/**
 * Deletes a Connect account this request created but couldn't save (connectOnboard's lost race): nobody has
 * onboarded on it, so nothing is lost. Best-effort: a failure is logged with the account id and Stripe's error
 * code only (no email, no message: Stripe's can quote what it was sent), for support to delete it in Stripe.
 */
async function discardUnusedAccount(stripe: Stripe, accountId: string): Promise<void> {
  try {
    await stripe.accounts.del(accountId);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    console.error(
      `Stripe Connect: couldn't delete unused account ${accountId}; delete it in the Stripe Dashboard.`,
      typeof code === "string" ? code : "unknown error",
    );
  }
}

export const connectOnboard: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const record = await requireApprovedOrganiser(deps.db, caller);
  const stripe = deps.stripe();
  const siteUrl = deps.siteUrl();

  let stripeAccountId = record.stripeAccountId;
  if (!stripeAccountId) {
    const account = await stripe.accounts.create({
      // Stripe's recommended way to describe an Express account: organisers
      // get the Express dashboard, Stripe collects their details, and the
      // platform pays Stripe's fees and covers losses (refunds, disputes).
      controller: {
        stripe_dashboard: { type: "express" },
        requirement_collection: "stripe",
        fees: { payer: "application" },
        losses: { payments: "application" },
      },
      country: "AU",
      email: record.contactEmail,
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      business_profile: { url: record.websiteUrl },
      metadata: { organiserId: record.organiserId },
    }).catch(stripeOnboardingError);
    // Saved only if the organiser is still there with no account: a second click (or tab) that created its own
    // meanwhile, or an account deletion that removed the application, leaves this one unused.
    const saved = await deps.db.query(
      `update public.organisers set stripe_account_id = $2 where id = $1 and stripe_account_id is null returning id`,
      [record.organiserId, account.id],
    );
    if (saved.length === 0) {
      await discardUnusedAccount(stripe, account.id);
      const [still] = await deps.db.query(`select 1 from public.organisers where id = $1`, [record.organiserId]);
      if (!still) throw new HttpError(404, "No organiser application found.");
      throw new HttpError(409, "Payouts setup was already started — refresh and try again.");
    }
    stripeAccountId = account.id;
  }

  const link = await stripe.accountLinks.create({
    account: stripeAccountId,
    type: "account_onboarding",
    refresh_url: `${siteUrl}/dashboard/payouts?refresh=1`,
    return_url: `${siteUrl}/dashboard/payouts?connected=1`,
  }).catch(stripeOnboardingError);
  return ok({ url: link.url });
};

/** Whether Stripe lets the account take payments and be paid out: both, or the host's paid tickets aren't sold. */
function payoutsEnabledOf(account: Stripe.Account): boolean {
  return Boolean(account.charges_enabled && account.payouts_enabled);
}

/**
 * The webhook's `account.updated`: Stripe changed something about a host's
 * account (verified it, or paused it for missing details), so its payout
 * status is read again, as connectRefresh does when the host opens Payouts.
 * The account is fetched rather than taken from the event: events can arrive
 * late or out of order. An account that isn't a host's is ignored. When it
 * leaves a host with paid events on sale switched off, the admins are told
 * (payoutsOffNotice). Throws when Stripe can't be asked or the email fails,
 * so the event is delivered again.
 */
export async function syncConnectedAccount(deps: Deps, accountId: string): Promise<void> {
  const [organiser] = await deps.db.query<{ id: string }>(`select id from public.organisers where stripe_account_id = $1`, [accountId]);
  if (!organiser) return;
  const payoutsEnabled = payoutsEnabledOf(await deps.stripe().accounts.retrieve(accountId));
  const changed = await deps.db.query(
    `update public.organisers set payouts_enabled = $2
      where stripe_account_id = $1 and payouts_enabled is distinct from $2 returning id`,
    [accountId, payoutsEnabled],
  );
  if (changed.length > 0) console.info(`A host's payouts were switched ${payoutsEnabled ? "on" : "off"} by Stripe.`);
  if (payoutsEnabled) return;
  // Judged by how things are, not by whether this delivery changed them: after an email that failed (thrown, so
  // Stripe delivers the event again), the next one finds the host already off and still sends it.
  const notice = await payoutsOffNotice(deps, organiser.id);
  if (notice) await emailOpsNoticeOnce(deps, payoutsOffKey(organiser.id), PAYOUTS_OFF_EVERY, notice, "payouts-off");
}

/** At most one alert a day about one host whose payouts are off while they have paid events on sale. */
const PAYOUTS_OFF_EVERY = "1 day";
const payoutsOffKey = (organiserId: string) => `payouts-off:${organiserId}`;

/**
 * What the admins are told when Stripe has switched a host's payouts off
 * while they have a paid event on sale: undefined when they have none.
 * Checkout already refuses its paid tickets (409), so buyers are being turned
 * away until the host puts it right.
 */
async function payoutsOffNotice(deps: Deps, organiserId: string): Promise<OpsNotice | undefined> {
  const [host] = await deps.db.query<{ name: string; on_sale: number }>(
    `select o.display_name as name, (select count(*)::int from public.events e
                      where e.organiser_id = o.id and e.status = 'published' and e.ticketing_mode = 'sheltuh' and e.ends_at > now()
                        and exists (select 1 from public.ticket_types t where t.event_id = e.id and t.price_cents > 0)) as on_sale
       from public.organisers o where o.id = $1`,
    [organiserId],
  );
  if (!host || host.on_sale === 0) return undefined;
  return {
    title: "A host's payouts were switched off by Stripe",
    lead: "They have paid events on sale, and buyers can't pay for them until payouts are back on.",
    facts: [`Host: ${subjectLine(host.name)}`, `On-sale paid events: ${host.on_sale}`],
    todo: [
      "In Stripe, Connect, Accounts: open the host's account to see what Stripe is asking for.",
      "Tell the host: Payouts in their dashboard takes them to Stripe to finish it. Sales start again by themselves once Stripe is satisfied.",
    ],
    raisedAt: new Date(),
  };
}

/**
 * POST /api/organisers/me/connect/refresh — re-syncs payoutsEnabled from
 * Stripe, the only source of truth for whether the organiser can be paid.
 */
export const connectRefresh: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const record = await requireApprovedOrganiser(deps.db, caller);
  if (!record.stripeAccountId) return ok(toOwnOrganiserView(record));

  const payoutsEnabled = payoutsEnabledOf(await deps.stripe().accounts.retrieve(record.stripeAccountId));
  await deps.db.query(`update public.organisers set payouts_enabled = $2 where id = $1`, [
    record.organiserId,
    payoutsEnabled,
  ]);
  if (record.payoutsEnabled && !payoutsEnabled) {
    // Found here before Stripe's event said so: the same alert, never at the cost of the host's own page.
    const notice = await payoutsOffNotice(deps, record.organiserId);
    if (notice) await raiseOpsNotice(deps, payoutsOffKey(record.organiserId), PAYOUTS_OFF_EVERY, notice);
  }
  return ok(toOwnOrganiserView({ ...record, payoutsEnabled }));
};
