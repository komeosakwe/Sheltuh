@AGENTS.md
@docs/PROJECT_CONTEXT.md

# When to use agents

- **Trivial** (one file, copy, config, a question): do it here, no agents.
- **Normal feature**: one implementing agent, then `code-reviewer`.
- **Touches auth, payments, personal data, RLS/grants, migrations or
  secrets**: `software-architect` plans first; `security-reviewer` after.
- **Visible UI**: before/after screenshots (skill `side-by-side`);
  `code-reviewer` checks them against the design.
- Parallel agents only for independent work; never parallel edits to the
  same files. Agents don't delegate to each other: the main session routes
  hand-offs and settles disagreements by reading the cited code.

# Quality gates (match `.github/workflows/ci.yml`)

Run `npm ci` first if `node_modules` is missing (and in `mobile/` for the app).

| Gate | Command |
| --- | --- |
| Route types (before tsc) | `npx next typegen` |
| Types | `npx tsc --noEmit` |
| Lint | `npm run lint` |
| Unit, component, API tests (PGlite) | `npm test` / `npx vitest run <path>` |
| API tests on Postgres | `TEST_DATABASE_URL=postgres://… npx vitest run tests/server` |
| Build | `npm run build` |
| E2E (Chromium, port 3177, `/api/*` mocked; Windows: `docs/testing.md`) | `npm run test:e2e` |
| App, in `mobile/` | `npm run typecheck`, `npx eslint .`, `npx jest --ci` |
| App bundle, in `mobile/` | `npx expo export --platform ios --platform android` and `npm run scan-bundle` (runs `node scripts/scan-bundle.mjs`) |

Say which gates ran, which were skipped and why. E2E when a browser flow
changed; build when routing or config changed; app gates when `mobile/` or
a file in `mobile/shared-modules.json` changed.

# Engineering rules

- Read before you change or claim anything. Git and the filesystem are the
  source of truth, not memory.
- Keep existing behaviour in both demo mode (no Supabase env) and live mode.
- Follow `docs/architecture.md`: routes are one-liners over
  `lib/server/handlers/*`; auth via `requireCaller`/`requireAdmin`, with
  ownership from the token (others' resources return 404); multi-step
  writes are atomic `private.*` functions; RLS on everywhere, no client
  grants; the UI calls the API only through `lib/api/*`.
- Grep every usage before changing a contract; read existing migrations
  before a schema change. Validate input at boundaries; never trust client
  price, status or ownership.
- Never get green by skipping or weakening tests, `any`, `@ts-ignore` /
  `@ts-expect-error`, unjustified lint disables, hard-coded values,
  swallowed errors or bypassed security controls.
- Find the root cause; no random fixes. Small reviewable changes; no new
  dependencies, speculative abstractions or rewrites without need.
- Never log or commit secrets, tokens, request bodies or `.env*` (only
  `.env.example`, with placeholders).
- Don't push, merge, deploy or touch production (Supabase, Stripe, Vercel,
  Cloudflare, DNS) unless the owner asks.

# Working conventions

- Parallel branches: git worktrees under `/var/tmp` (skill `worktree`).
  Hard-link `node_modules` with `cp -al` from a worktree on the same base,
  never symlink; `mobile/` needs its own.
- Never `git stash` (it's shared across worktrees). Stop only processes you
  started, by pid.
- No destructive git or database operations without the owner's approval.
- Migrations are new files only (an unapplied one may be edited). SQL is
  applied to production before the code that needs it merges.
- Fees live only in `lib/fees.ts`.
- Copy: short, sentence case, Australian English; "host" in fan copy;
  "Australia", not Melbourne.
- Figma is the design source of truth unless the owner says otherwise. Show
  before/after screenshots for every visible change.
- New user-facing features ship behind an off-by-default flag.
