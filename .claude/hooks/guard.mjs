// PreToolUse guard: turns the CLAUDE.md rules that matter most into checks.
// It is a backstop, not a sandbox: a determined shell command can get past it. CI and the reviewers still decide.
// Exit 0 = no opinion (normal permissions apply). Exit 2 = blocked, and the agent sees the reason.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const REVIEW_ONLY = new Set([
  "code-reviewer", "security-reviewer", "software-architect", "ux-accessibility-reviewer",
  "visual-qa", "release-engineer", "gate-runner", "Explore",
]);

function block(reason) {
  process.stderr.write(`Blocked by .claude/hooks/guard.mjs: ${reason}\n`);
  process.exit(2);
}

let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
} catch {
  block("could not read the hook input");
}
const tool = input.tool_name;
const args = input.tool_input ?? {};
const cwd = input.cwd || process.cwd();
const git = (...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

if (tool === "Bash" && REVIEW_ONLY.has(input.agent_type)) {
  const cmd = String(args.command ?? "");
  const mutatingGit =
    /\bgit\b[^\n;&|]*?\s(commit|push|stash|reset|checkout|switch|restore|clean|merge|rebase|cherry-pick|apply|am|add|rm|mv)\b/;
  if (mutatingGit.test(cmd)) block(`${input.agent_type} is review-only: no git commands that change the repo.`);
  if (/\bsed\b[^\n;&|]*\s(-i|--in-place)/.test(cmd)) block(`${input.agent_type} is review-only: no in-place edits.`);
}

if (tool === "Edit" || tool === "Write") {
  const file = path.resolve(cwd, String(args.file_path ?? ""));
  let root = null;
  try {
    root = git("rev-parse", "--show-toplevel");
  } catch {
    // Not in a git checkout: the migration check does not apply.
  }
  const rel = root ? path.relative(root, file).split(path.sep).join("/") : "";

  // A migration already on main may have run in production. Ones still on this branch stay editable.
  if (/^supabase\/migrations\/.+\.sql$/.test(rel)) {
    for (const ref of ["origin/main", "main"]) {
      let onMain = false;
      try {
        git("cat-file", "-e", `${ref}:${rel}`);
        onMain = true;
      } catch {
        // Not on this ref, or the ref is not here.
      }
      if (onMain) block(`${rel} is already on main. Add a new migration instead.`);
    }
  }

  if (/\.(ts|tsx|mts|js|jsx|mjs)$/.test(file) && !/[\\/]\.claude[\\/]/.test(file)) {
    let before = String(args.old_string ?? "");
    if (tool === "Write") {
      try {
        before = readFileSync(file, "utf8");
      } catch {
        before = "";
      }
    }
    const after = String(args.new_string ?? args.content ?? "");
    const count = (text, re) => (text.match(re) ?? []).length;
    const banned = [
      [/@ts-(ignore|nocheck)\b/g, "@ts-ignore / @ts-nocheck"],
      [/\b(it|test|describe)(\.\w+)*\.only\(/g, "a focused test (.only)"],
      // A skip with a title turns a test off for good. Playwright's conditional test.skip(condition, why) is allowed.
      [/\b(it|test|describe)(\.\w+)*\.skip\(\s*["'`]/g, "a skipped test (.skip)"],
    ];
    for (const [re, what] of banned) {
      if (count(after, re) > count(before, re)) block(`this adds ${what}. Fix the cause, or report it to the manager.`);
    }
  }
}
process.exit(0);
