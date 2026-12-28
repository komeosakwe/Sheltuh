import { describe, expect, it } from "vitest";
import { advisoriesIn, evaluate, listErrors } from "../scripts/check-npm-audit.mjs";

/**
 * scripts/check-npm-audit.mjs: how an `npm audit --json` report is sorted
 * against the reviewed list (scripts/npm-audit-ignore.json). The audit itself
 * needs the network, so CI runs it as its own job; this covers the decisions.
 */

const advisory = (id: string, name: string, severity: string) => ({
  source: 1,
  name,
  title: `${name}: something`,
  url: `https://github.com/advisories/${id}`,
  severity,
  range: "<9",
});

// As npm reports it: `left` has its own advisories; `parent` is only affected through `left` (a string in `via`).
const report = {
  vulnerabilities: {
    left: { via: [advisory("GHSA-aaaa-aaaa-aaaa", "left", "high"), advisory("GHSA-bbbb-bbbb-bbbb", "left", "moderate")] },
    parent: { via: ["left"] },
    right: { via: [advisory("GHSA-cccc-cccc-cccc", "right", "critical")] },
  },
};

const entry = (id: string, pkg: string, project = "web", reviewBy = "2027-03-01") => ({
  id,
  project,
  package: pkg,
  reason: "Not reachable.",
  reviewed: "2026-12-01",
  reviewBy,
});

const ids = (list: { id: string }[]) => list.map((a) => a.id);

describe("check-npm-audit", () => {
  it("reads each advisory once, and not the packages that only depend on an affected one", () => {
    expect(advisoriesIn(report).map((a) => [a.package, a.id, a.severity])).toEqual([
      ["left", "GHSA-aaaa-aaaa-aaaa", "high"],
      ["left", "GHSA-bbbb-bbbb-bbbb", "moderate"],
      ["right", "GHSA-cccc-cccc-cccc", "critical"],
    ]);
    expect(advisoriesIn({})).toEqual([]);
  });

  it("high and critical advisories that aren't listed fail; moderate ones are only counted", () => {
    const result = evaluate(report, { ignore: [] }, "web", "2026-12-28");
    expect(ids(result.unlisted)).toEqual(["GHSA-aaaa-aaaa-aaaa", "GHSA-cccc-cccc-cccc"]);
    expect(ids(result.belowThreshold)).toEqual(["GHSA-bbbb-bbbb-bbbb"]);
    expect([result.accepted, result.overdue, result.stale]).toEqual([[], [], []]);
  });

  it("a listed advisory passes until its review date, for its own project and package only", () => {
    const list = { ignore: [entry("GHSA-aaaa-aaaa-aaaa", "left"), entry("GHSA-cccc-cccc-cccc", "right", "mobile")] };
    const web = evaluate(report, list, "web", "2027-03-01");
    expect(ids(web.accepted)).toEqual(["GHSA-aaaa-aaaa-aaaa"]);
    expect(ids(web.unlisted)).toEqual(["GHSA-cccc-cccc-cccc"]);
    expect(web.overdue).toEqual([]);

    const later = evaluate(report, list, "web", "2027-03-02");
    expect(ids(later.overdue)).toEqual(["GHSA-aaaa-aaaa-aaaa"]);
    expect(later.accepted).toEqual([]);

    // The same id under another package's name isn't covered.
    const other = evaluate(report, { ignore: [entry("GHSA-aaaa-aaaa-aaaa", "right")] }, "web", "2026-12-28");
    expect(ids(other.unlisted)).toEqual(["GHSA-aaaa-aaaa-aaaa", "GHSA-cccc-cccc-cccc"]);
  });

  it("an entry for an advisory that's no longer reported is stale, and doesn't fail", () => {
    const gone = entry("GHSA-dddd-dddd-dddd", "left");
    const result = evaluate({ vulnerabilities: {} }, { ignore: [gone] }, "web", "2028-01-01");
    expect(result).toEqual({ unlisted: [], overdue: [], accepted: [], stale: [gone], belowThreshold: [] });
  });

  it("the list must be complete: every field, and real dates", () => {
    expect(listErrors({ ignore: [entry("GHSA-aaaa-aaaa-aaaa", "left")] })).toEqual([]);
    expect(listErrors({})).toEqual(['The list needs an "ignore" array.']);
    expect(listErrors({ ignore: [{ ...entry("GHSA-aaaa-aaaa-aaaa", "left"), reason: " ", reviewBy: "next spring" }] })).toEqual([
      'ignore[0] (GHSA-aaaa-aaaa-aaaa): "reason" is missing.',
      'ignore[0] (GHSA-aaaa-aaaa-aaaa): "reviewBy" must be a date, YYYY-MM-DD.',
    ]);
  });

  it("the committed list is well formed", async () => {
    const list = (await import("../scripts/npm-audit-ignore.json")).default;
    expect(listErrors(list)).toEqual([]);
  });
});
