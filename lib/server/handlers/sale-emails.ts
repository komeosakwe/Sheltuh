/**
 * The organiser's "Sale emails" setting (docs/architecture.md, "Sale emails";
 * supabase/migrations/20261227000000_host_sale_emails.sql): whether Sheltüh
 * emails them when tickets to their events sell. On until they turn it off.
 */
import type { SaleEmailsSetting } from "@/lib/api/types";
import { requireCaller } from "../auth";
import { hostSalesSchemaMissing } from "../host-sales";
import { HttpError, okPrivate, readJson, tooManyRequests, windowSeconds } from "../http";
import type { Handler } from "../route";
import { fail } from "../validation";
import { requireApprovedOrganiser } from "./organiser-guard";

/** Changes per account (take_rate_limit bucket 'sale_email_settings'). */
export const SALE_EMAILS_LIMIT = { limit: 30, window: "1 hour" } as const;

const NOT_YET = "Sale emails aren't available yet.";

/**
 * GET /api/organisers/me/sale-emails — `{ available, enabled }` for the
 * caller's own organiser. `available: false` while the database lacks the
 * migration (the page then leaves the switch out). 401; 403 not an approved
 * organiser. `private, no-store`.
 */
export const getSaleEmails: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  try {
    const [row] = await deps.db.query<{ enabled: boolean }>(
      `select not exists (select 1 from private.host_sale_email_opt_outs x where x.organiser_id = $1) as enabled`,
      [organiser.organiserId],
    );
    return okPrivate({ available: true, enabled: row.enabled } satisfies SaleEmailsSetting);
  } catch (err) {
    if (await hostSalesSchemaMissing(deps.db, err)) return okPrivate({ available: false, enabled: false } satisfies SaleEmailsSetting);
    throw err;
  }
};

/**
 * PUT /api/organisers/me/sale-emails — body exactly `{ "enabled": boolean }`.
 * 200 SaleEmailsSetting (also when nothing changed); 400 fieldErrors.enabled;
 * 401; 403 not an approved organiser; 429 past 30 changes an hour; 503 while
 * the database lacks the migration. Off stops an email already waiting too.
 */
export const setSaleEmails: Handler = async (req, _params, deps) => {
  const caller = await requireCaller(req, deps.verifyAccessToken);
  const organiser = await requireApprovedOrganiser(deps.db, caller);
  const body = await readJson(req);
  const extra = Object.keys(body).some((key) => key !== "enabled");
  if (typeof body.enabled !== "boolean" || extra) {
    fail({ enabled: extra ? "Send only `enabled`." : "Must be true or false." });
  }
  const enabled = body.enabled as boolean;
  let result: string;
  try {
    const [row] = await deps.db.query<{ result: string }>(
      `select private.set_host_sale_emails($1, $2, $3, $4, $5::interval) as result`,
      [organiser.organiserId, caller.userId, enabled, SALE_EMAILS_LIMIT.limit, SALE_EMAILS_LIMIT.window],
    );
    result = row.result;
  } catch (err) {
    if (await hostSalesSchemaMissing(deps.db, err)) throw new HttpError(503, NOT_YET);
    throw err;
  }
  switch (result) {
    case "updated":
    case "unchanged":
      return okPrivate({ available: true, enabled } satisfies SaleEmailsSetting);
    case "not_approved":
      throw new HttpError(403, "Your organiser application must be approved before you can change this.");
    case "rate_limited":
      throw tooManyRequests("Too many changes. Try again later.", windowSeconds(SALE_EMAILS_LIMIT.window));
  }
  throw new Error("set_host_sale_emails returned an unknown result.");
};
