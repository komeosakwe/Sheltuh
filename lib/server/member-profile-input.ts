import { MAX_MEMBER_PHOTO_DESCRIPTION_LENGTH } from "@/lib/member-photo-rules";
import {
  isMemberInterest,
  MAX_MEMBER_INTERESTS,
  MAX_PROFILE_LINK_LENGTH,
  MAX_PROFILE_LINKS,
  type MemberInterest,
} from "@/lib/member-profile-extras";
import { checkExternalTicketUrl, type ExternalTicketUrlProblem } from "@/lib/ticketing";
import { EMOJI_TAG_SEQUENCE, parseMessageText } from "./message-input";
import { parseHandle, SOCIAL_RULES } from "./organiser-input";
import { containsLink, hasInvisibleOrControl, parseDisplayName } from "./profile-input";
import { fail } from "./validation";

/**
 * A member's profile edits (docs/architecture.md, "Member profiles"): what
 * other verified members see once the profile is visible.
 */

/** Mirrors the profiles.bio check constraint (code points, like char_length). */
export const MAX_BIO_LENGTH = 200;

export interface ProfilePatch {
  displayName?: string;
  profileVisible?: boolean;
  /** null clears it. */
  bio?: string | null;
  /** Without the '@'; null clears it. */
  instagramHandle?: string | null;
  interests?: MemberInterest[];
  spotifyPath?: string | null;
  links?: string[];
}

const LINK_TOO_LONG = `Must be ${MAX_PROFILE_LINK_LENGTH} characters or fewer.`;
const LINK_ERRORS: Record<ExternalTicketUrlProblem, string> = {
  too_long: LINK_TOO_LONG,
  not_https: "Use the page's secure address, starting with https://",
  invalid: "Enter the page's full address, like example.com/you.",
  credentials: "Enter the address without a username or password.",
  port: "Enter the address without a port number.",
  ip_address: "Use the site's name, not an IP address.",
  localhost: "Enter a public page.",
  single_label: "Enter the site's full name, like example.com.",
  shortener: "Link shorteners and link-in-bio pages can't be used. Paste the page's own address.",
};

/** null, [] or blank clears; a repeat counts once. */
function parseInterests(value: unknown, errors: Record<string, string>): MemberInterest[] | undefined {
  if (value === null) return [];
  if (!Array.isArray(value) || !value.every(isMemberInterest)) {
    errors.interests = "Choose from the list.";
    return undefined;
  }
  const interests = [...new Set(value)];
  if (interests.length > MAX_MEMBER_INTERESTS) {
    errors.interests = `Pick up to ${MAX_MEMBER_INTERESTS}.`;
    return undefined;
  }
  return interests;
}

/**
 * Links by the external ticket link's rules (checkExternalTicketUrl: https
 * only, a public site's own name, no credentials, port, IP address or
 * shortener), stored as the URL parser writes them. One typed without a
 * scheme gets https://. Errors are on `links.{position sent}`.
 */
function parseLinks(value: unknown, errors: Record<string, string>): string[] | undefined {
  if (value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_PROFILE_LINKS) {
    errors.links = `Add up to ${MAX_PROFILE_LINKS} links.`;
    return undefined;
  }
  const links = value.map((entry: unknown, i) => {
    if (entry === null || (typeof entry === "string" && entry.trim() === "")) return null;
    if (typeof entry !== "string") {
      errors[`links.${i}`] = LINK_ERRORS.invalid;
      return null;
    }
    // Before any parsing. A kept link is never longer than it was typed but for its scheme and escapes, checked below.
    const text = entry.trim();
    if (text.length > MAX_PROFILE_LINK_LENGTH) {
      errors[`links.${i}`] = LINK_TOO_LONG;
      return null;
    }
    const check = checkExternalTicketUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if (!check.ok) errors[`links.${i}`] = LINK_ERRORS[check.problem];
    else if (check.url.length > MAX_PROFILE_LINK_LENGTH) errors[`links.${i}`] = LINK_TOO_LONG;
    else return check.url;
    return null;
  });
  return [...new Set(links.filter((link) => link !== null))];
}

/**
 * PATCH /api/profiles/me body. Every field is optional (absent: unchanged).
 * `bio` is cleaned like an organiser's bio (parseMessageText: no control,
 * invisible or text-direction characters, line breaks normalised, no stacked
 * marks), at most 200 characters; `instagramHandle` follows the organiser
 * handle rules (a leading '@' is dropped), and `spotifyPath` the organiser
 * Spotify rule (a link on open.spotify.com, or its path; nothing else). null
 * or blank clears any of them. `interests` and `links` replace what's there.
 */
export function parseProfilePatch(body: Record<string, unknown>): ProfilePatch {
  const errors: Record<string, string> = {};
  const patch: ProfilePatch = {};
  if (body.displayName !== undefined) patch.displayName = parseDisplayName(body.displayName, "displayName", errors);
  if (body.profileVisible !== undefined) {
    if (typeof body.profileVisible === "boolean") patch.profileVisible = body.profileVisible;
    else errors.profileVisible = "Must be true or false.";
  }
  if (body.bio !== undefined) {
    if (body.bio === null || (typeof body.bio === "string" && body.bio.trim() === "")) patch.bio = null;
    else patch.bio = parseMessageText(body.bio, "bio", errors, { allowLinks: true, label: "Bios", maxLength: MAX_BIO_LENGTH });
  }
  if (body.instagramHandle !== undefined) {
    const rule = SOCIAL_RULES.find((r) => r.field === "instagramHandle")!;
    const handle = parseHandle(body.instagramHandle, rule, errors);
    if (handle !== undefined) patch.instagramHandle = handle;
  }
  if (body.interests !== undefined) patch.interests = parseInterests(body.interests, errors);
  if (body.spotifyPath !== undefined) {
    const path = parseHandle(body.spotifyPath, SOCIAL_RULES.find((r) => r.field === "spotifyPath")!, errors);
    if (path !== undefined) patch.spotifyPath = path;
  }
  if (body.links !== undefined) patch.links = parseLinks(body.links, errors);
  if (Object.keys(errors).length > 0) fail(errors);
  return patch;
}

/**
 * PATCH /api/profiles/me/photos/{photoId} body: `{description}`, a member
 * photo's alt text and caption. null or blank clears it (null returned).
 * Otherwise cleaned like a bio (parseMessageText: no control, invisible or
 * text-direction characters, no stacked marks), with the display name's
 * check for characters that render as nothing (hasInvisibleOrControl;
 * emoji and script joiners excepted), on one line (every run of
 * whitespace, line breaks included, becomes one space), at most
 * MAX_MEMBER_PHOTO_DESCRIPTION_LENGTH characters, and without links (it's a
 * description, and shows on a photo anyone who may see the profile sees).
 * 400 with fieldErrors.description.
 */
export function parsePhotoDescription(body: Record<string, unknown>): string | null {
  const value = body.description;
  if (value === null || (typeof value === "string" && value.trim() === "")) return null;
  const errors: Record<string, string> = {};
  if (value === undefined) {
    errors.description = "Write a description, or send null to remove it.";
  } else {
    const text = parseMessageText(value, "description", errors, {
      allowLinks: true,
      label: "Descriptions",
      maxLength: MAX_MEMBER_PHOTO_DESCRIPTION_LENGTH,
    });
    if (text) {
      const oneLine = text.replace(/\s+/g, " ");
      // The display name's check for characters that render as nothing (Hangul
      // fillers, the blank Braille pattern, other default-ignorables), so a
      // description can't show up blank. The joiners parseMessageText allows
      // (inside emoji and some scripts, and emoji flag tags) are kept.
      if (hasInvisibleOrControl(oneLine.replace(EMOJI_TAG_SEQUENCE, "").replace(/[\u200C\u200D]/g, ""))) {
        errors.description = "Descriptions can't contain invisible characters.";
      } else if (containsLink(oneLine)) {
        errors.description = "Descriptions can't include links.";
      } else {
        return oneLine;
      }
    }
  }
  fail(errors);
}
