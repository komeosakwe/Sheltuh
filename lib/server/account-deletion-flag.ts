/**
 * Deleting an account yourself (docs/architecture.md, "Account deletion") is
 * behind ACCOUNT_DELETION (.env.example): "1" turns it on. Anything else (the
 * default) and every deletion route is a 503 `account_deletion_unavailable`
 * with nothing read or changed (requireAccountDeletion,
 * ./handlers/account-deletion.ts), just as before its migration:
 * /account/delete then says to email support, who delete accounts by hand.
 *
 * Keep it off until 20270101000000_account_deletion.sql is applied and the
 * privacy policy says what a deletion removes and keeps.
 *
 * Server-only (never NEXT_PUBLIC_). The routes read it when called, so tests
 * can stub it; /account/delete is static, so it reads it when it's built:
 * redeploy after changing it (Vercel needs that for any variable).
 */
export function accountDeletionEnabled(): boolean {
  return process.env.ACCOUNT_DELETION === "1";
}
