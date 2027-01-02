---
name: ship-pr
description: Get a finished claude/* branch ready to merge — run the quality gates, re-read the diff, push, open a pull request with gh api REST, and wait for CI on the head commit. Use when work is done and verified. Merging needs the owner's explicit approval.
---

# Ship a pull request

`gh` porcelain (`gh pr`, `gh repo view`) uses GraphQL, which is
unavailable: use `gh api` REST.

1. **Gates** (see `CLAUDE.md`): `npx next typegen`, `npx tsc --noEmit`,
   `npm run lint`, `npm test`, `npm run build` if routing or config
   changed, `npm run test:e2e` if a browser flow changed, and the `mobile/`
   gates if the app or a shared module changed. Note any skipped, and why.
2. **Re-read** `git diff origin/main...HEAD` in full: no secrets, `.env*`,
   debug output, stray files or unrelated changes. `git status` is clean.
3. **Push** the branch (only `claude/*`, never `main`, never force):
   `git push -u origin claude/<topic>`.
4. **Open the PR**:

   ```bash
   REPO=$(git remote get-url origin | sed -E 's#.*github.com[:/](.*)\.git$#\1#; s#.*github.com[:/]##')
   gh api repos/$REPO/pulls -f head=claude/<topic> -f base=main \
     -f title="<short, sentence case>" -f body="$(cat /path/to/body.md)" --jq .html_url
   ```

   Body: what changed and why, gates run with results, screenshots for
   visible changes, database changes and their order, anything unverified.
5. **Wait for CI** on the head sha:

   ```bash
   SHA=$(git rev-parse HEAD)
   gh api repos/$REPO/commits/$SHA/check-runs --jq '.check_runs[] | "\(.name): \(.status) \(.conclusion)"'
   ```

   Poll until every run is `completed`. On a failure, read the job log
   (`gh api repos/$REPO/actions/jobs/<id>/logs`), fix the root cause, push
   again, and wait on the new sha.
6. **Merge only when the owner explicitly says so**, and only once any
   database change it needs is applied (skill `db-apply`):
   `gh api -X PUT repos/$REPO/pulls/<n>/merge -f merge_method=merge`.
