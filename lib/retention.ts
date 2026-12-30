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
 * private.purge_social_data, last defined in supabase/migrations/20261231000500_profile_extras_event_reports.sql.
 */
export const RESOLVED_REPORT_YEARS = 2;

/**
 * A released username (the account's deletion included) is held, with no account, this many days before anyone
 * can claim it: private.member_usernames_hold, supabase/migrations/20261201000100_member_usernames.sql.
 */
export const USERNAME_HOLD_DAYS = 30;

/**
 * Ticket transfer offers that were declined, cancelled or expired (the typed names and email of someone who never
 * accepted) are deleted this many days after their event ends: private.purge_operational_data, last defined in
 * supabase/migrations/20261230000000_ga_ticket_holds.sql. Accepted ones are kept, as orders are.
 */
export const UNACCEPTED_TRANSFER_DAYS = 30;

/**
 * An invite to make an account (the email it was sent to) is deleted this many days after it was accepted, cancelled
 * or ran out: private.purge_operational_data, last defined in supabase/migrations/20261230000000_ga_ticket_holds.sql.
 */
export const ACCOUNT_INVITE_DAYS = 90;

/**
 * The account deletion log (an account's id and when it was deleted; nothing else about the person) is deleted this
 * many days after the deletion: private.purge_account_deletions,
 * supabase/migrations/20270101000000_account_deletion.sql. Long enough for the owner's weekly PostHog erase and to
 * re-apply deletions after a backup restore (docs/supabase-setup.md, "Account deletion").
 */
export const ACCOUNT_DELETION_LOG_DAYS = 35;

/**
 * The note that confirms a deletion is the one place a deleted account's email address is held: on its outbox job,
 * until the note is sent (minutes, normally). The job is deleted, address and all, this many days after the
 * deletion, sent or not: private.purge_account_deletions, supabase/migrations/20270101000000_account_deletion.sql.
 */
export const ACCOUNT_DELETED_EMAIL_DAYS = 7;
