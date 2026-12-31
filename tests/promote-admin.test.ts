import { describe, expect, it } from "vitest";
import { setAdminRole, USAGE, type AuthAdmin } from "@/scripts/admin-role";

/** `npm run promote-admin` (scripts/admin-role.ts) against a stand-in for Supabase Auth's admin API. */

interface FakeUser {
  id: string;
  email: string;
  email_confirmed_at?: string;
  app_metadata: Record<string, unknown>;
}

/** Merges app_metadata as Supabase Auth does: a key left out stays, and a null removes it. */
function fakeAuth(users: FakeUser[]) {
  const updates: { id: string; app_metadata: Record<string, unknown> }[] = [];
  const admin: AuthAdmin = {
    async listUsers({ page, perPage }) {
      return { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null };
    },
    async updateUserById(id, { app_metadata }) {
      updates.push({ id, app_metadata });
      const user = users.find((u) => u.id === id)!;
      for (const [key, value] of Object.entries(app_metadata)) {
        if (value === null) delete user.app_metadata[key];
        else user.app_metadata[key] = value;
      }
      return { error: null };
    },
    async getUserById(id) {
      return { data: { user: users.find((u) => u.id === id) ?? null }, error: null };
    },
  };
  return { admin, updates };
}

async function run(argv: string[], users: FakeUser[]) {
  const { admin, updates } = fakeAuth(users);
  const out: string[] = [];
  const errors: string[] = [];
  const code = await setAdminRole({ argv, makeAdmin: () => admin, print: (line) => out.push(line), printError: (line) => errors.push(line) });
  return { code, out, errors, updates };
}

const VERIFIED = "2027-01-01T00:00:00.000Z";

describe("promote-admin", () => {
  it("grants admin to a verified account, and refuses an unverified one", async () => {
    const users: FakeUser[] = [
      { id: "u1", email: "Alex@Sheltuh.test", email_confirmed_at: VERIFIED, app_metadata: { provider: "email" } },
      { id: "u2", email: "new@sheltuh.test", app_metadata: { provider: "email" } },
    ];
    expect(await run(["alex@sheltuh.test"], users)).toMatchObject({ code: 0, out: ["alex@sheltuh.test is now an admin."], errors: [] });
    expect(users[0].app_metadata).toEqual({ provider: "email", role: "admin" });

    expect(await run(["new@sheltuh.test"], users)).toMatchObject({ code: 1, errors: ["new@sheltuh.test hasn't verified their email yet."], updates: [] });
    expect(users[1].app_metadata).toEqual({ provider: "email" });
  });

  it("revokes the role (admin or sales) from any account, verified or not, keeping the rest of its app_metadata", async () => {
    const users: FakeUser[] = [
      { id: "u1", email: "alex@sheltuh.test", email_confirmed_at: VERIFIED, app_metadata: { provider: "email", role: "admin" } },
      { id: "u2", email: "dana@sheltuh.test", app_metadata: { provider: "email", role: "sales" } },
      { id: "u3", email: "kim@sheltuh.test", app_metadata: { provider: "google", role: "admin" } },
    ];
    for (const [i, email] of ["alex@sheltuh.test", "dana@sheltuh.test", "kim@sheltuh.test"].entries()) {
      const res = await run([email, "--revoke"], users);
      expect(res).toMatchObject({ code: 0, out: [`Removed ${email}'s role (admin or sales).`], errors: [], updates: [{ id: users[i].id, app_metadata: { role: null } }] });
      expect(users[i].app_metadata).not.toHaveProperty("role");
    }
    expect(users.map(({ app_metadata }) => app_metadata.provider)).toEqual(["email", "email", "google"]);
  });

  it("fails a revoke that doesn't take, and says nothing was granted to someone who isn't there", async () => {
    const users: FakeUser[] = [{ id: "u1", email: "dana@sheltuh.test", app_metadata: { role: "sales" } }];
    const { admin } = fakeAuth(users);
    const stuck: AuthAdmin = { ...admin, updateUserById: async () => ({ error: null }) };
    const errors: string[] = [];
    expect(await setAdminRole({ argv: ["dana@sheltuh.test", "--revoke"], makeAdmin: () => stuck, print: () => {}, printError: (line) => errors.push(line) })).toBe(1);
    expect(errors[0]).toMatch(/^dana@sheltuh\.test still has the role "sales"\./);

    expect(await run(["nobody@sheltuh.test", "--revoke"], users)).toMatchObject({ code: 1, errors: ["No account found for nobody@sheltuh.test."], updates: [] });
    expect(await run(["nobody@sheltuh.test"], users)).toMatchObject({ code: 1, updates: [] });
  });

  it("needs an address before it reaches Supabase", async () => {
    let made = false;
    const errors: string[] = [];
    const code = await setAdminRole({
      argv: ["--revoke"],
      makeAdmin: () => {
        made = true;
        return fakeAuth([]).admin;
      },
      print: () => {},
      printError: (line) => errors.push(line),
    });
    expect([code, errors, made]).toEqual([1, [USAGE], false]);
  });
});
