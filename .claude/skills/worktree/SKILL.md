---
name: worktree
description: Create a git worktree for a parallel branch (claude/<topic>) under /var/tmp with hard-linked node_modules, and clean up finished ones. Use when starting work that runs alongside another branch, or when disk is low.
---

# Worktrees

Never `git stash` (the stash is shared by every worktree). Never symlink
`node_modules`.

## Create

```bash
git fetch origin
git worktree add -b claude/<topic> /var/tmp/wt-<topic> origin/main
```

Hard-link `node_modules` from an existing worktree **on the same base**
(same `package-lock.json`), otherwise run `npm ci`:

```bash
SRC=/var/tmp/wt-<other>   # or the main checkout
cmp -s "$SRC/package-lock.json" /var/tmp/wt-<topic>/package-lock.json \
  && cp -al "$SRC/node_modules" /var/tmp/wt-<topic>/node_modules \
  || (cd /var/tmp/wt-<topic> && npm ci)
```

`mobile/` has its own package and lockfile: do the same with
`mobile/node_modules` and `mobile/package-lock.json`, only if you'll touch
the app.

Hard links share file contents: never edit files inside `node_modules`.

## Clean up

- `git worktree list` to see them. Remove a finished one (merged, or the
  owner says so) with `git worktree remove /var/tmp/wt-<topic>`; don't
  remove worktrees other sessions may be using.
- Disk low (`df -h /var/tmp`): delete the `.next` build caches of finished
  worktrees first (`rm -rf /var/tmp/wt-<topic>/.next`); they rebuild.
