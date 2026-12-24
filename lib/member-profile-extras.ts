/**
 * What a member profile carries beside the photo, bio and Instagram
 * (docs/architecture.md, "Covers, links and interests"). Shared by the
 * server, the website and the app; the ids and limits are also the database's
 * checks (supabase/migrations/20261231000500_profile_extras_event_reports.sql):
 * change them together.
 */

/** The interests a member picks from, in the order they're offered. */
export const MEMBER_INTERESTS = [
  { id: "live-music", label: "Live music" },
  { id: "art", label: "Art" },
  { id: "pop-ups", label: "Pop-ups" },
  { id: "fashion", label: "Fashion" },
  { id: "film", label: "Film" },
  { id: "food-and-drink", label: "Food & drink" },
  { id: "markets", label: "Markets" },
  { id: "clubs", label: "Clubs" },
  { id: "theatre", label: "Theatre" },
  { id: "workshops", label: "Workshops" },
] as const;

export type MemberInterest = (typeof MEMBER_INTERESTS)[number]["id"];

export const MAX_MEMBER_INTERESTS = 5;

/** Links beside Instagram and Spotify (5 with them). */
export const MAX_PROFILE_LINKS = 3;
export const MAX_PROFILE_LINK_LENGTH = 300;

export function isMemberInterest(value: unknown): value is MemberInterest {
  return MEMBER_INTERESTS.some((interest) => interest.id === value);
}
