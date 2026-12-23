import { MAX_MEMBER_INTERESTS, validateDisplayName, type MemberInterest, type ProfilePatchInput, type ProfileRecord } from "~/shared";

/** The API's limit for a bio (profiles.bio), counted in code points. */
export const BIO_MAX = 200;

export interface ProfileFields {
  displayName: string;
  bio: string;
  instagramHandle: string;
  username: string;
  /** "open.spotify.com/user/alexchen": the server takes it from there. */
  spotifyPath: string;
  /** The other links, one per field shown, blanks and all: the server's errors name them by position. */
  links: string[];
  interests: MemberInterest[];
  /** Whether other members can open the profile (the API's profileVisible). */
  visible: boolean;
}
export type ProfileErrors = Partial<Record<Exclude<keyof ProfileFields, "visible" | "links"> | "adult", string>> & {
  /** By position (an error about them all is on the first). */
  links?: Partial<Record<number, string>>;
};

/** Interests, Spotify and links can be shown and saved: a server without them yet leaves them out of the profile. */
export const hasExtras = (profile: ProfileRecord) => profile.interests !== undefined;

/** A link as it's read and typed, without its https:// (the server puts it back) or a bare site's last slash. */
export const shownLink = (url: string) => url.replace(/^https:\/\//, "").replace(/^([^/]+)\/$/, "$1");

export const ADULT_ERROR = "Confirm you’re 18 or over to make a profile.";

const lengthOf = (text: string) => Array.from(text).length;

const INSTAGRAM = "instagram.com/";

export function fieldsOf(profile: ProfileRecord | null, username = ""): ProfileFields {
  return {
    displayName: profile?.displayName ?? "",
    bio: profile?.bio ?? "",
    // F2 writes the link out: "instagram.com/alexchen".
    instagramHandle: profile?.instagramHandle ? `${INSTAGRAM}${profile.instagramHandle}` : "",
    username,
    spotifyPath: profile?.spotifyUrl ? shownLink(profile.spotifyUrl) : "",
    links: (profile?.links ?? []).map((link) => shownLink(link.url)),
    interests: [...(profile?.interests ?? [])],
    visible: profile?.profileVisible ?? false,
  };
}

/** What the Instagram field shows once it's left: the link, or nothing. */
export function instagramLink(text: string): string {
  const name = instagramName(text);
  return name ? `${INSTAGRAM}${name}` : "";
}

/** One more or one fewer; a sixth isn't taken. */
export function withInterest(chosen: readonly MemberInterest[], id: MemberInterest): MemberInterest[] {
  if (chosen.includes(id)) return chosen.filter((other) => other !== id);
  return chosen.length < MAX_MEMBER_INTERESTS ? [...chosen, id] : [...chosen];
}

/** The API's `fieldErrors` on the form's fields, or null when none of them is one. */
export function errorsFrom(fieldErrors: Record<string, string>): ProfileErrors | null {
  const { displayName, username, bio, instagramHandle, spotifyPath, interests, adultConfirmed } = fieldErrors;
  const errors: ProfileErrors = { displayName, username, bio, instagramHandle, spotifyPath, interests, adult: adultConfirmed };
  const links = Object.entries(fieldErrors).flatMap(([key, text]) => {
    const at = /^links(?:\.(\d+))?$/.exec(key);
    return at ? [[Number(at[1] ?? 0), text]] : [];
  });
  if (links.length > 0) errors.links = Object.fromEntries(links);
  return Object.values(errors).some(Boolean) ? errors : null;
}

/** The username as the API takes it: no "@", no spaces around it. */
export const usernameOf = (text: string) => text.trim().replace(/^@/, "");

/** The username alone, from what was typed or pasted: "@alex", "instagram.com/alex/", "https://www.instagram.com/alex?x=1". */
export function instagramName(text: string): string {
  const typed = text.trim();
  const link = /^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/([^/?#]+)/i.exec(typed);
  return (link?.[1] ?? typed).replace(/^@/, "");
}

/** The rules the phone can check before asking (the API has the rest, and its words win). */
export function profileErrors(fields: ProfileFields, adult: boolean): ProfileErrors {
  const errors: ProfileErrors = {};
  const name = validateDisplayName(fields.displayName);
  if (name) errors.displayName = name;
  if (lengthOf(fields.bio.trim()) > BIO_MAX) errors.bio = `Keep your bio to ${BIO_MAX} characters or fewer.`;
  if (!adult) errors.adult = ADULT_ERROR;
  return errors;
}

/** The bio's label, as F2 counts it: "Bio · 80 / 200" (the API's limit; the Figma's is 150). */
export const bioLabel = (bio: string) => `Bio · ${lengthOf(bio)} / ${BIO_MAX}`;

/** Only what changed from `profile`; null clears a field. */
export function profileChanges(profile: ProfileRecord | null, fields: ProfileFields): ProfilePatchInput {
  const changes: ProfilePatchInput = {};
  const name = fields.displayName.trim();
  if (name !== (profile?.displayName ?? "")) changes.displayName = name;
  const bio = fields.bio.trim() || null;
  if (bio !== (profile?.bio ?? null)) changes.bio = bio;
  const handle = instagramName(fields.instagramHandle) || null;
  if (handle !== (profile?.instagramHandle ?? null)) changes.instagramHandle = handle;
  if (!profile || hasExtras(profile)) {
    const before = fieldsOf(profile);
    const spotify = fields.spotifyPath.trim();
    if (spotify !== before.spotifyPath) changes.spotifyPath = spotify || null;
    const links = fields.links.map((link) => link.trim());
    const filled = links.filter(Boolean);
    if (filled.join("\n") !== before.links.join("\n")) changes.links = filled.length > 0 ? links : null;
    if (fields.interests.join() !== before.interests.join()) changes.interests = fields.interests;
  }
  if (fields.visible !== (profile?.profileVisible ?? false)) changes.profileVisible = fields.visible;
  return changes;
}
