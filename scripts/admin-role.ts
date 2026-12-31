/**
 * What `npm run promote-admin` does (scripts/promote-admin.ts runs it with a
 * real Supabase client; tests/promote-admin.test.ts with a stand-in). Granting
 * admin needs an account that has verified its email. Revoking takes any
 * account's role away, verified or not: an unverified account that somehow
 * has one should lose it, not keep it.
 */
import type { User } from "@supabase/supabase-js";

type AuthUser = Pick<User, "id" | "email" | "email_confirmed_at" | "app_metadata">;

/** The parts of `supabase.auth.admin` used, as a service-role client has them. */
export interface AuthAdmin {
  listUsers(params: { page: number; perPage: number }): Promise<{ data: { users: AuthUser[] }; error: Error | null }>;
  updateUserById(id: string, attributes: { app_metadata: { role: "admin" | null } }): Promise<{ error: Error | null }>;
  getUserById(id: string): Promise<{ data: { user: AuthUser | null }; error: Error | null }>;
}

export type Print = (line: string) => void;

export const USAGE = "Usage: npm run promote-admin -- someone@example.com [--revoke]";

async function findUserByEmail(admin: AuthAdmin, email: string): Promise<AuthUser | undefined> {
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const match = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (match || data.users.length === 0) return match;
  }
}

/** Grants admin, or with --revoke removes whichever role the account has (admin or sales). Resolves to the exit code. */
export async function setAdminRole({ argv, makeAdmin, print, printError }: { argv: readonly string[]; makeAdmin: () => AuthAdmin; print: Print; printError: Print }): Promise<number> {
  const email = argv.find((a) => !a.startsWith("--"));
  const revoke = argv.includes("--revoke");
  if (!email) {
    printError(USAGE);
    return 1;
  }

  const admin = makeAdmin();
  const user = await findUserByEmail(admin, email);
  if (!user) {
    printError(revoke ? `No account found for ${email}.` : `No account found for ${email}. They need to sign up (and verify their email) first.`);
    return 1;
  }
  if (!revoke && !user.email_confirmed_at) {
    printError(`${email} hasn't verified their email yet.`);
    return 1;
  }

  // Supabase Auth merges app_metadata into what's there: a key left out stays,
  // and only a null removes it. So revoking sends role: null, and the account
  // is read back to be sure the role is gone (or set).
  const { error } = await admin.updateUserById(user.id, { app_metadata: { role: revoke ? null : "admin" } });
  if (error) throw error;
  const { data, error: readError } = await admin.getUserById(user.id);
  if (readError) throw readError;
  const role: unknown = data.user?.app_metadata?.role;
  if (revoke ? role !== undefined && role !== null : role !== "admin") {
    printError(
      revoke
        ? `${email} still has the role "${String(role)}". Nothing else was changed; remove it in the SQL editor (docs/supabase-setup.md).`
        : `${email} isn't an admin after the update. Try again.`,
    );
    return 1;
  }
  print(revoke ? `Removed ${email}'s role (admin or sales).` : `${email} is now an admin.`);
  return 0;
}
