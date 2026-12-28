/**
 * Deleting an account yourself (docs/architecture.md, "Account deletion") is
 * behind ACCOUNT_DELETION (.env.example): "1" turns it on. Anything else (the
 * default) and every deletion route is a 503 `account_deletion_unavailable`
 * with nothing read or changed (requireAccountDeletion,
 * ./handlers/account-deletion.ts), just as before its migration:
 * /account/delete then says to email support, who delete accounts by hand.
 *
 * Keep it off until both migrations are applied
 * (20270101000000_account_deletion.sql, then
 * 20270101000100_account_deletion_email.sql) and docs/DEPLOYMENT.md's
 * "Account deletion" checks are done.
 *
 * Server-only (never NEXT_PUBLIC_). The routes read it when called, so tests
 * can stub it; /account/delete, /privacy and /help are static, so they read
 * it when they're built: redeploy after changing it (Vercel needs that for
 * any variable). On, /privacy gains "Deleting your account" and /help its
 * answer; off, both read as before.
 */
export function accountDeletionEnabled(): boolean {
  return process.env.ACCOUNT_DELETION === "1";
}
