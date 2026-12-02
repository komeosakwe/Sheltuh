/**
 * How long Sheltüh keeps things, as the public pages say it (/privacy, /account/delete). Each figure is the
 * database's own: change it here only together with the purge that enforces it, in a new migration.
 */

/**
 * The door's check-in log (who checked each ticket in, when, undo reasons) and tickets' check-in times are
 * deleted this many months after their event ends: private.purge_analytics, last defined in
 * supabase/migrations/20261022000000_external_ticketing.sql (`e.ends_at < now() - interval '25 months'`).
 */
export const CHECK_IN_LOG_MONTHS = 25;

/**
 * A resolved report about a message keeps its copy of the evidence this many years after it was resolved:
 * private.purge_social_data, last defined in supabase/migrations/20261201000100_member_usernames.sql.
 */
export const RESOLVED_REPORT_YEARS = 2;
