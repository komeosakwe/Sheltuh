import { describe, expect, it } from "vitest";
import type { OrganiserStatus } from "@/lib/api/types";
import { isKnownOrganiser, organisersHref, organisersPageCurrent, type OrganiserLoad } from "@/lib/organiser-nav";

/**
 * Where the site's own "For organisers" links go (the header, the phone drawer, the footer): an
 * approved organiser straight to /dashboard, everyone else to the For organisers page. The frame
 * hint (lib/organiser-frame-hint.ts) stands in only while the record loads.
 */

const loading: OrganiserLoad = { loading: true, organiser: null, error: null };
const record = (status: OrganiserStatus): OrganiserLoad => ({ loading: false, organiser: { status }, error: null });
const none: OrganiserLoad = { loading: false, organiser: null, error: null };
const failed: OrganiserLoad = { loading: false, organiser: null, error: "Couldn't load your organiser status." };

const href = (signedIn: boolean, load: OrganiserLoad, hinted = false) =>
  organisersHref(isKnownOrganiser({ signedIn, record: load, hinted }));

describe("For organisers' destination", () => {
  it("an approved organiser goes to /dashboard, hint or not", () => {
    expect(href(true, record("approved"))).toBe("/dashboard");
    expect(href(true, record("approved"), true)).toBe("/dashboard");
  });

  it("while the record loads, the hint decides: /dashboard with it, the For organisers page without", () => {
    expect(href(true, loading, true)).toBe("/dashboard");
    expect(href(true, loading, false)).toBe("/organisers");
  });

  it("the record overrules a stale hint: pending, rejected or no application go to the For organisers page", () => {
    for (const status of ["pending", "rejected"] as const) expect(href(true, record(status), true)).toBe("/organisers");
    expect(href(true, none, true)).toBe("/organisers");
  });

  it("a record that failed to load isn't known: the For organisers page (its application says what went wrong, with Try again)", () => {
    expect(href(true, failed, true)).toBe("/organisers");
  });

  it("signed out, still signing in, or in the demo (accounts not configured: signedIn false): the For organisers page", () => {
    expect(href(false, record("approved"), true)).toBe("/organisers");
    expect(href(false, loading, true)).toBe("/organisers");
  });
});

describe("For organisers' aria-current (organisersPageCurrent)", () => {
  it("is the page on /organisers, and part of the place on the application", () => {
    expect(organisersPageCurrent("/organisers")).toBe("page");
    expect(organisersPageCurrent("/organisers/")).toBe("page");
    expect(organisersPageCurrent("/organisers/apply")).toBe("true");
  });

  it("is nothing on an organiser's public page, the join and submit pages, or anywhere else", () => {
    for (const path of ["/organisers/8c4f6f8e-0d5b-4a51-9a3e-2f6f0b0d1a11", "/organisers/join", "/organisers/submit", "/organisersx", "/", "/pricing"]) {
      expect(organisersPageCurrent(path)).toBeUndefined();
    }
  });
});
