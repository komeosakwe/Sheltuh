import { describe, expect, it } from "vitest";
import {
  currentNewsletterConsent,
  isFooterConsentVersion,
  isSignedInConsentVersion,
  newsletterConsent,
  NEWSLETTER_CONSENTS,
  NEWSLETTER_CURRENT_VERSIONS,
} from "@/lib/newsletter";

// lib/newsletter.ts: the weekly email's consent wording, append-only.

describe("the consent registry", () => {
  it("holds the four 2026-12 versions, each naming its own source, with the approved wording", () => {
    expect(Object.keys(NEWSLETTER_CONSENTS).sort()).toEqual([
      "app_signup-2026-12",
      "footer-2026-12",
      "settings-2026-12",
      "web_signup-2026-12",
    ]);
    for (const [version, consent] of Object.entries(NEWSLETTER_CONSENTS)) {
      // The database's checks: "<source>-YYYY-MM", and the version starts with its own source.
      expect(version).toMatch(/^[a-z_]{1,20}-[0-9]{4}-[0-9]{2}$/);
      expect(version.startsWith(`${consent.source}-`)).toBe(true);
      expect(consent.label).toBe("Send me what's on each week");
      expect(consent.hint).toBe("One email a week. Unsubscribe any time.");
      // What's stored is what was shown.
      expect(consent.text).toBe("Send me what's on each week. One email a week. Unsubscribe any time.");
      expect(consent.text.length).toBeLessThanOrEqual(1000);
    }
  });

  it("is frozen: entries can't be changed at runtime", () => {
    expect(Object.isFrozen(NEWSLETTER_CONSENTS)).toBe(true);
    for (const consent of Object.values(NEWSLETTER_CONSENTS)) expect(Object.isFrozen(consent)).toBe(true);
    expect(Object.isFrozen(NEWSLETTER_CURRENT_VERSIONS)).toBe(true);
  });

  it("every current version is in the registry, for its own surface", () => {
    for (const [source, version] of Object.entries(NEWSLETTER_CURRENT_VERSIONS)) {
      expect(NEWSLETTER_CONSENTS[version]?.source).toBe(source);
      expect(currentNewsletterConsent(source as keyof typeof NEWSLETTER_CURRENT_VERSIONS)).toMatchObject({ version, source });
    }
  });

  it("looks up only its own versions (never inherited properties or other types)", () => {
    expect(newsletterConsent("footer-2026-12")?.source).toBe("footer");
    for (const value of ["toString", "__proto__", "constructor", "", "footer-2027-01", 1, null, undefined, {}]) {
      expect(newsletterConsent(value)).toBeUndefined();
    }
  });

  it("the footer takes only footer versions; signed-in opt-ins only sign-up and Settings versions", () => {
    expect(isFooterConsentVersion("footer-2026-12")).toBe(true);
    expect(isFooterConsentVersion("settings-2026-12")).toBe(false);
    for (const version of ["web_signup-2026-12", "app_signup-2026-12", "settings-2026-12"]) {
      expect(isSignedInConsentVersion(version)).toBe(true);
    }
    expect(isSignedInConsentVersion("footer-2026-12")).toBe(false);
    expect(isSignedInConsentVersion("support-2026-12")).toBe(false);
  });
});
