import { afterEach, describe, expect, it, vi } from "vitest";
import { reportOrganiserApplicationSubmitted, reportOrganiserCtaClick } from "@/lib/organiser-tracking";

/** The For organisers funnel (lib/organiser-tracking.ts): the same event to PostHog and to Google Tag Manager, nothing about who. */

const track = vi.fn();
vi.mock("@/lib/analytics", () => ({ track: (...args: unknown[]) => track(...args) }));
const googleTagOrganiserCtaClick = vi.fn();
const googleTagOrganiserApplicationSubmitted = vi.fn();
vi.mock("@/lib/google-tag", () => ({
  googleTagOrganiserCtaClick: (...args: unknown[]) => googleTagOrganiserCtaClick(...args),
  googleTagOrganiserApplicationSubmitted: (...args: unknown[]) => googleTagOrganiserApplicationSubmitted(...args),
}));

afterEach(() => vi.clearAllMocks());

describe("the For organisers funnel", () => {
  it("a Create your event press goes to both, with only where it was", () => {
    reportOrganiserCtaClick("end");
    expect(track).toHaveBeenCalledWith("organiser_cta_click", { cta_location: "end" });
    expect(googleTagOrganiserCtaClick).toHaveBeenCalledWith("end");
  });

  it("an accepted application goes to both, with only whether it was sent again", () => {
    reportOrganiserApplicationSubmitted(true);
    expect(track).toHaveBeenCalledWith("organiser_application_submitted", { resubmitted: true });
    expect(googleTagOrganiserApplicationSubmitted).toHaveBeenCalledWith(true);
  });
});
