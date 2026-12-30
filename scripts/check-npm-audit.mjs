// Checks the production dependencies of a package against npm's advisory
// database (`npm audit --omit=dev`) and fails on any high or critical
// advisory that isn't on the reviewed list in scripts/npm-audit-ignore.json.
// CI runs it for the web app and the native app (.github/workflows/ci.yml);
// see docs/testing.md, "Dependency advisories".
//
//   node scripts/check-npm-audit.mjs            the web app (repo root)
//   node scripts/check-npm-audit.mjs mobile     the native app
//
// It reads package-lock.json only, so it needs no `npm ci` first. Plain Node,
// no dependencies. Exit 0: nothing new. Exit 1: a new advisory, a list entry
// past its review date, or a malformed list. Exit 2: the audit itself didn't
// run (no network, registry error), which is not a pass.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIST_PATH = path.join(root, "scripts", "npm-audit-ignore.json");
const BLOCKING = new Set(["high", "critical"]);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ENTRY_FIELDS = ["id", "project", "package", "reason", "reviewed", "reviewBy"];

/**
 * The advisories in an `npm audit --json` report, one per (id, package).
 * `vulnerabilities[name].via` holds advisories as objects and, for packages
 * that are only affected through a dependency, that dependency's name as a
 * string: only the objects are advisories.
 * @param {{ vulnerabilities?: Record<string, { via?: unknown[] }> }} report
 * @returns {{ id: string, package: string, severity: string, title: string, url: string }[]}
 */
export function advisoriesIn(report) {
  const found = new Map();
  for (const entry of Object.values(report.vulnerabilities ?? {})) {
    for (const via of entry.via ?? []) {
      if (!via || typeof via !== "object") continue;
      const { url = "", name = "", severity = "", title = "", source } = /** @type {Record<string, any>} */ (via);
      const id = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/.exec(url)?.[0] ?? `npm-${source}`;
      found.set(`${id} ${name}`, { id, package: name, severity, title, url });
    }
  }
  return [...found.values()].sort((a, b) => `${a.package} ${a.id}`.localeCompare(`${b.package} ${b.id}`));
}

/**
 * Problems with the list itself: every entry needs each field, and real dates.
 * @param {unknown} list
 * @returns {string[]}
 */
export function listErrors(list) {
  const entries = /** @type {{ ignore?: unknown }} */ (list)?.ignore;
  if (!Array.isArray(entries)) return ['The list needs an "ignore" array.'];
  const errors = [];
  entries.forEach((entry, i) => {
    const label = `ignore[${i}]${entry?.id ? ` (${entry.id})` : ""}`;
    for (const field of ENTRY_FIELDS) {
      if (typeof entry?.[field] !== "string" || entry[field].trim() === "") errors.push(`${label}: "${field}" is missing.`);
    }
    for (const field of ["reviewed", "reviewBy"]) {
      const value = entry?.[field];
      if (typeof value === "string" && !(DATE.test(value) && !Number.isNaN(Date.parse(value)))) {
        errors.push(`${label}: "${field}" must be a date, YYYY-MM-DD.`);
      }
    }
  });
  return errors;
}

/**
 * Sorts a report's advisories against the list, for one project.
 * @param {Parameters<typeof advisoriesIn>[0]} report
 * @param {{ ignore: Record<string, string>[] }} list
 * @param {string} project "web" or "mobile"
 * @param {string} today YYYY-MM-DD
 */
export function evaluate(report, list, project, today) {
  const entries = list.ignore.filter((e) => e.project === project);
  const entryFor = (/** @type {{ id: string, package: string }} */ a) => entries.find((e) => e.id === a.id && e.package === a.package);
  const all = advisoriesIn(report);
  const blocking = all.filter((a) => BLOCKING.has(a.severity));
  return {
    /** High or critical, and not on the list: fails. */
    unlisted: blocking.filter((a) => !entryFor(a)),
    /** On the list, still reported, and past its review date: fails. */
    overdue: blocking.filter((a) => (entryFor(a)?.reviewBy ?? today) < today),
    /** On the list and within its review date. */
    accepted: blocking.filter((a) => (entryFor(a)?.reviewBy ?? "") >= today),
    /** On the list but no longer reported: the entry can go. */
    stale: entries.filter((e) => !all.some((a) => a.id === e.id && a.package === e.package)),
    /** Moderate and lower: reported, never failing. */
    belowThreshold: all.filter((a) => !BLOCKING.has(a.severity)),
  };
}

function runAudit(/** @type {string} */ dir) {
  const result = spawnSync("npm", ["audit", "--omit=dev", "--json"], {
    cwd: dir,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
  });
  // npm exits 1 when it finds anything, so the exit code says nothing: the report must parse and be a report.
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    throw new Error(`npm audit printed no report (${result.error?.message ?? result.stderr?.trim().split("\n")[0] ?? "no output"}).`);
  }
  if (report.error || typeof report.vulnerabilities !== "object" || !report.metadata) {
    throw new Error(`npm audit failed: ${report.error?.summary ?? report.error?.code ?? "no vulnerabilities section"}.`);
  }
  return report;
}

function main() {
  const dir = process.argv[2] ?? ".";
  const project = path.resolve(root, dir) === root ? "web" : path.relative(root, path.resolve(root, dir)).split(path.sep).join("/");
  const list = JSON.parse(readFileSync(LIST_PATH, "utf8"));
  const errors = listErrors(list);
  if (errors.length > 0) {
    console.error(`scripts/npm-audit-ignore.json:\n${errors.map((e) => `  ${e}`).join("\n")}`);
    process.exit(1);
  }
  let report;
  try {
    report = runAudit(path.resolve(root, dir));
  } catch (error) {
    console.error(`${project}: ${/** @type {Error} */ (error).message}`);
    process.exit(2);
  }
  const today = new Date().toISOString().slice(0, 10);
  const { unlisted, overdue, accepted, stale, belowThreshold } = evaluate(report, list, project, today);
  const line = (/** @type {{ id: string, package: string, severity: string, title: string }} */ a) =>
    `  ${a.severity.padEnd(8)} ${a.package}  ${a.id}  ${a.title}`;

  console.log(`${project}: production dependencies, ${report.metadata.dependencies?.prod ?? "?"} packages.`);
  if (belowThreshold.length > 0) console.log(`Below the threshold (moderate or lower, not failing): ${belowThreshold.length}.`);
  if (accepted.length > 0) console.log(`On the reviewed list:\n${accepted.map(line).join("\n")}`);
  for (const entry of stale) {
    console.log(`::notice::${entry.id} (${entry.package}, ${project}) is no longer reported: remove it from scripts/npm-audit-ignore.json.`);
  }
  if (overdue.length > 0) {
    console.error(`Past their review date in scripts/npm-audit-ignore.json (look again, then update or remove the entry):\n${overdue.map(line).join("\n")}`);
  }
  if (unlisted.length > 0) {
    console.error(
      `High or critical, and not on the reviewed list:\n${unlisted.map((a) => `${line(a)}\n           ${a.url}`).join("\n")}\n` +
        "Update the dependency, or add a reviewed entry to scripts/npm-audit-ignore.json (docs/testing.md, \"Dependency advisories\").",
    );
  }
  if (unlisted.length > 0 || overdue.length > 0) process.exit(1);
  console.log("Nothing high or critical outside the reviewed list.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
