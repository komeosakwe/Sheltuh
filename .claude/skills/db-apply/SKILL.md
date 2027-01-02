---
name: db-apply
description: Apply merged or approved Supabase migrations to production, or run a read-only production query, from the owner's database folder with the Supabase CLI. Use only when the owner approves a database change; SQL goes to production before the code that needs it merges.
---

# Apply migrations to production

Production is live, with paying customers. Apply only with the owner's
explicit approval for this change. The commands run in **the owner's
database folder** (a checkout on the owner's PC that's already linked to
the project; its location is in memory, not in this repo).

Never print secrets, read `.env*` values or echo connection strings.

1. **Update** the folder: `git pull --ff-only` (stop if it isn't a fast
   forward).
2. **Dry run**: `npx supabase db push --remote --dry-run`. It lists the
   migrations that would run; check they're exactly the expected ones.
3. **Check the SQL** of each listed migration is additive: new tables,
   columns with safe defaults, new functions, indexes, grants that match
   the no-client-access model. Stop and ask the owner about any `drop`,
   `truncate`, `delete`, `alter ... type`, column rename or anything that
   rewrites or locks a large table.
4. **Apply**: `npx supabase db push --remote --yes`.
5. **Verify** read-only:

   ```bash
   npx supabase db query --remote --read-only --output-format json "<sql>"
   ```

   e.g. the new table or function exists, RLS is on. Select only the
   columns you need; never select personal data.
6. Report what was applied, the verification output (no secrets or
   personal data), and that the dependent code can now merge.
