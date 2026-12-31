/**
 * Grants (or with --revoke, removes) Sheltüh admin access for an existing
 * account. Granting needs an already-verified account; --revoke removes
 * whichever role it has (admin or sales), verified or not, and fails unless
 * reading the account back shows none.
 *
 * This is the only way an account becomes an admin: there's no API route or
 * sign-up option for it. It sets `app_metadata.role = "admin"`, which only a
 * service-role key can write and which the API re-reads from Supabase Auth
 * on every request (lib/server/deps.ts).
 *
 * Usage (needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY, e.g. in
 * .env.local):
 *   npm run promote-admin -- someone@example.com
 *   npm run promote-admin -- someone@example.com --revoke
 *
 * The admin must sign out and back in (or wait up to an hour for their
 * session to refresh) before the admin screens appear; the API itself
 * honours the change immediately. The logic, and its tests, live in
 * scripts/admin-role.ts and tests/promote-admin.test.ts.
 */
import { createClient } from "@supabase/supabase-js";
import { setAdminRole } from "./admin-role";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`Missing ${name}. Add it to .env.local (see docs/supabase-setup.md).`);
    process.exit(1);
  }
  return value;
}

setAdminRole({
  argv: process.argv.slice(2),
  makeAdmin: () =>
    createClient(requireEnv("NEXT_PUBLIC_SUPABASE_URL"), requireEnv("SUPABASE_SECRET_KEY"), {
      auth: { persistSession: false, autoRefreshToken: false },
    }).auth.admin,
  print: (line) => console.log(line),
  printError: (line) => console.error(line),
})
  .then((code) => process.exit(code))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
