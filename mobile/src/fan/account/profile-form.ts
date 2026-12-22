import { validateDisplayName, type ProfilePatchInput, type ProfileRecord } from "~/shared";

/** The API's limit for a bio (profiles.bio), counted in code points. */
export const BIO_MAX = 200;

export interface ProfileFields {
  displayName: string;
  bio: string;
  instagramHandle: string;
}
export type ProfileErrors = Partial<Record<keyof ProfileFields | "adult", string>>;

export const ADULT_ERROR = "Confirm you’re 18 or over to make a profile.";

const lengthOf = (text: string) => Array.from(text).length;

export function fieldsOf(profile: ProfileRecord | null): ProfileFields {
  return { displayName: profile?.displayName ?? "", bio: profile?.bio ?? "", instagramHandle: profile?.instagramHandle ?? "" };
}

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

/** "160 left", or "12 over" past the limit. */
export function bioCount(bio: string): string {
  const left = BIO_MAX - lengthOf(bio);
  return left >= 0 ? `${left} left` : `${-left} over`;
}

/** Only what changed from `profile`; null clears a field. */
export function profileChanges(profile: ProfileRecord | null, fields: ProfileFields): ProfilePatchInput {
  const changes: ProfilePatchInput = {};
  const name = fields.displayName.trim();
  if (name !== (profile?.displayName ?? "")) changes.displayName = name;
  const bio = fields.bio.trim() || null;
  if (bio !== (profile?.bio ?? null)) changes.bio = bio;
  const handle = instagramName(fields.instagramHandle) || null;
  if (handle !== (profile?.instagramHandle ?? null)) changes.instagramHandle = handle;
  return changes;
}
