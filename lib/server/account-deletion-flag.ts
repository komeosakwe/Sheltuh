/**
 * KEEP THIS OFF until the account deletion checks marked BLOCKING in
 * docs/DEPLOYMENT.md have passed on the live project, and turn it on before
 * building the app for the stores: Apple requires an app with accounts to
 * delete them in the app.
 *
 * Deleting an account (docs/architecture.md, "Account deletion") is behind
 * ACCOUNT_DELETION (.env.example): "1" turns it on. Anything else (the
 * default) and every deletion route is a 503 `account_deletion_unavailable`
 * with nothing read or changed (requireAccountDeletion,
 * ./handlers/account-deletion.ts), just as before its migrations: the website
 * and the app send people to support instead. /account/delete signed out,
 * /help and /privacy say so too. Its migrations:
 * 20270101000000_account_deletion.sql, 20270101000100_account_deletion_email.sql
 * and 20270101000300_account_deletion_requests.sql.
 *
 * Server-only (never NEXT_PUBLIC_). The routes read it when called, so tests
 * can stub it; those three pages are static, so they read it when they're
 * built: redeploy after changing it (Vercel needs that for any variable).
 */
export function accountDeletionEnabled(): boolean {
  return process.env.ACCOUNT_DELETION === "1";
}
