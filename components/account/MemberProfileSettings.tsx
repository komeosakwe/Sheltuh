"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/Button";
import { CharacterCount, flatFieldClass, flatLabelClass } from "@/components/ui/Field";
import { Notice } from "@/components/ui/Section";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import DisplayNameField from "@/components/whos-going/DisplayNameField";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { ownMemberPageHref } from "@/components/nav/useNavAccount";
import { ApiError, type GetToken } from "@/lib/api/client";
import { updateMyProfile } from "@/lib/api/profiles";
import type { ProfilePatchInput, ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { endSentence, normaliseDisplayName, validateDisplayName } from "@/lib/display-name";
import type { ProfileChange } from "@/lib/auth/useProfile";
import { handleFromProfileUrl } from "@/lib/organiser-profile";
import AvatarField, { avatarOf } from "./AvatarField";

/** The server's limit (profiles.bio), counted in code points like the database. */
export const MAX_MEMBER_BIO_LENGTH = 200;
type Field = "displayName" | "bio" | "instagramHandle" | "profileVisible";
/** In the form's order, so the first error focused is the first one on screen. */
const FIELD_ORDER: readonly Field[] = ["displayName", "bio", "instagramHandle", "profileVisible"];
// The display name keeps the id it had in its own form (DisplayNameField derives its hint, count and error ids from it).
const fieldId = (field: Field) => (field === "displayName" ? "account-name" : `member-${field}`);

const length = (text: string) => Array.from(text).length;

function errorMessage(err: unknown): string {
  if (err instanceof SessionExpiredError) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof ApiError && err.status >= 400 && err.status < 500) return err.message;
  return "Couldn’t save your profile. Try again.";
}

/**
 * A typed handle as sent: trimmed, a pasted instagram.com/name link or "@name" reduced to the name (the @ is
 * drawn in the field), null to clear. Anything else goes as typed, for the API to answer.
 */
function handleForRequest(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  return handleFromProfileUrl("instagramHandle", trimmed) ?? trimmed.replace(/^@(?=[^@\s])/, "");
}

/** What's in the fields, as typed. */
interface FormValues {
  displayName: string;
  bio: string;
  instagramHandle: string;
  profileVisible: boolean;
}

const formValues = (profile: ProfileRecord): FormValues => ({
  displayName: profile.displayName,
  bio: profile.bio ?? "",
  instagramHandle: profile.instagramHandle ?? "",
  profileVisible: profile.profileVisible ?? false,
});

/** The fields as they'd be sent, so spaces around the words (or a username typed as a link) aren't a difference. */
const forRequest = (values: FormValues): Required<ProfilePatchInput> => ({
  displayName: normaliseDisplayName(values.displayName),
  bio: values.bio.trim() || null,
  instagramHandle: handleForRequest(values.instagramHandle),
  profileVisible: values.profileVisible,
});

/** `values` with `from`'s in the given fields. */
const withFields = (values: FormValues, from: FormValues, fields: readonly Field[]): FormValues =>
  fields.reduce((next, field) => ({ ...next, [field]: from[field] }), values);

/** What a save confirms: the new name if it changed, and where the profile now stands if any of it did. */
function savedMessage(input: ProfilePatchInput, updated: ProfileRecord): string {
  const parts = ["Saved."];
  if (input.displayName !== undefined) parts.push(`Events you’ve joined now show ${endSentence(updated.displayName)}`);
  if (input.profileVisible !== undefined || input.bio !== undefined || input.instagramHandle !== undefined) {
    parts.push(
      updated.profileVisible
        ? "Other members can now open your profile from Who’s Going lists."
        : "Your profile is hidden: other members see your name only.",
    );
  }
  return parts.join(" ");
}

/**
 * The Your profile section's editor on /account and /profile (docs/architecture.md,
 * "Member profiles"): the photo, then one form for the display name, a short bio,
 * your Instagram username and whether other members can open your profile
 * from Who's Going lists (off by default). One Save sends only what changed,
 * in one `PATCH /profiles/me` (it takes the name too), so the name and the
 * rest are saved together and the API's errors land on their own fields. Save is
 * off until something would be sent (spaces around the words don't count). The
 * photo is saved on its own as soon as it's chosen. A suspended member can't
 * change any of it.
 */
export default function MemberProfileSettings({
  profile,
  getToken,
  onSaved,
  onMissing,
  returnTo,
  showMemberPageLink = true,
}: {
  profile: ProfileRecord;
  getToken: GetToken;
  onSaved: (change: ProfileChange) => void;
  /** The profile has gone (404, e.g. deleted in another tab). */
  onMissing: () => void;
  /** Where a "Sign in" after an expired session comes back to: the page showing the card (/account or /profile). */
  returnTo: string;
  /** "See your profile as members see it" once they can: off on /profile, whose head has its own link. */
  showMemberPageLink?: boolean;
}) {
  const [values, setValues] = useState(() => formValues(profile));
  /** The fields in the save on its way, or null. */
  const [sending, setSending] = useState<readonly Field[] | null>(null);
  const saving = sending !== null;
  // The profile the fields started from. The card can open on the page's shared copy, which is then
  // checked again (lib/auth/useProfile.ts), and a save elsewhere (the photo, another tab) changes it
  // too: a field the person hasn't touched follows the new profile, one they've edited keeps their
  // words (so does one being saved, until its own reply), and Save compares against the new one, so it
  // never sends back a value they didn't change. Set while rendering, React's pattern for state that
  // follows a prop.
  const [seen, setSeen] = useState(profile);
  const [baseline, setBaseline] = useState(values);
  if (seen !== profile) {
    const next = formValues(profile);
    const typed = forRequest(values);
    const before = forRequest(baseline);
    const followed = FIELD_ORDER.filter(
      (field) => next[field] !== baseline[field] && typed[field] === before[field] && !sending?.includes(field),
    );
    setSeen(profile);
    setBaseline(next);
    if (followed.length > 0) setValues(withFields(values, next, followed));
  }
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const focusFirstError = useRef(false);

  useEffect(() => {
    if (!focusFirstError.current) return;
    focusFirstError.current = false;
    const first = FIELD_ORDER.find((field) => errors[field]);
    if (first) document.getElementById(fieldId(first))?.focus();
  }, [errors]);

  /** A field was edited: what was said about the last save, and about this field, no longer stands. */
  function edit<F extends Field>(field: F, value: FormValues[F]) {
    setValues((current) => ({ ...current, [field]: value }));
    setSaved(null);
    setError(null);
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
  }

  const request = forRequest(values);
  const current = forRequest(formValues(profile));
  const changedFields = FIELD_ORDER.filter((field) => request[field] !== current[field]);
  const changed = changedFields.length > 0;
  // Counted as it's saved: the spaces and new lines around it don't take up any of the 200.
  const bioLength = length(values.bio.trim());

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !changed) return;
    setError(null);
    setSaved(null);
    const nextErrors: Partial<Record<Field, string>> = {};
    const nameError = validateDisplayName(values.displayName);
    if (nameError) nextErrors.displayName = nameError;
    if (bioLength > MAX_MEMBER_BIO_LENGTH) {
      nextErrors.bio = `Your bio must be ${MAX_MEMBER_BIO_LENGTH} characters or fewer.`;
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      focusFirstError.current = true;
      return;
    }
    const input: ProfilePatchInput = Object.fromEntries(changedFields.map((field) => [field, request[field]]));
    setSending(changedFields);
    try {
      const updated = await updateMyProfile(input, getToken);
      onSaved((latest) => ({ ...updated, ...avatarOf(latest) }));
      // What was saved, as the server has it, unless the field was edited meanwhile: that's the next save's.
      const next = formValues(updated);
      setBaseline((latest) => withFields(latest, next, changedFields));
      setValues((latest) => {
        const unedited = changedFields.filter((field) => latest[field] === values[field] || latest[field] === request[field]);
        return withFields(latest, next, unedited);
      });
      setSaved(savedMessage(input, updated));
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        onMissing();
        return;
      }
      const fieldErrors = err instanceof ApiError ? err.fieldErrors : undefined;
      const known = FIELD_ORDER.filter((field) => fieldErrors?.[field]);
      if (fieldErrors && known.length > 0) {
        setErrors(Object.fromEntries(known.map((field) => [field, fieldErrors[field]])));
        focusFirstError.current = true;
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setSending(null);
    }
  }

  if (profile.suspended) {
    return <p className="text-sm text-muted">Suspended profiles can&rsquo;t be changed or shown to other members.</p>;
  }

  const memberPageHref = ownMemberPageHref(profile);
  const describedBy = (field: Field, ...notes: string[]) =>
    [...notes, errors[field] ? `${fieldId(field)}-error` : null].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-4 pt-2">
      {/* The photo's sign-in comes back to the section itself (ProfileCard's #member-profile). */}
      <AvatarField
        profile={profile}
        getToken={getToken}
        onSaved={onSaved}
        onMissing={onMissing}
        returnTo={`${returnTo}#member-profile`}
      />

      <form
        noValidate
        aria-label="Your profile"
        aria-busy={saving}
        onSubmit={handleSubmit}
        className="flex flex-col gap-2"
      >
        <DisplayNameField
          id={fieldId("displayName")}
          value={values.displayName}
          onChange={(value) => edit("displayName", value)}
          error={errors.displayName}
          flat
        />

        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId("bio")} className={flatLabelClass}>
            Bio (optional)
          </label>
          <textarea
            id={fieldId("bio")}
            rows={2}
            value={values.bio}
            onChange={(e) => edit("bio", e.target.value)}
            aria-invalid={errors.bio ? true : undefined}
            aria-describedby={describedBy("bio", "member-bio-count")}
            className={flatFieldClass}
          />
          <CharacterCount id="member-bio-count" length={bioLength} max={MAX_MEMBER_BIO_LENGTH} />
          {errors.bio && (
            <p id={`${fieldId("bio")}-error`} className="text-sm text-danger error-icon">
              {errors.bio}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId("instagramHandle")} className={flatLabelClass}>
            Instagram username (optional)
          </label>
          <div className="relative">
            {/* Drawn, not typed: it's never part of the value. A pasted link or "@name" loses its extra parts once
                the field is left, so the @ isn't shown twice. */}
            <span
              aria-hidden="true"
              data-handle-prefix=""
              className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-base text-muted sm:text-sm"
            >
              @
            </span>
            <input
              id={fieldId("instagramHandle")}
              value={values.instagramHandle}
              placeholder="username"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => edit("instagramHandle", e.target.value)}
              onBlur={() => setValues((latest) => ({ ...latest, instagramHandle: handleForRequest(latest.instagramHandle) ?? "" }))}
              aria-invalid={errors.instagramHandle ? true : undefined}
              aria-describedby={describedBy("instagramHandle")}
              className={`${flatFieldClass} pl-9`}
            />
          </div>
          {errors.instagramHandle && (
            <p id={`${fieldId("instagramHandle")}-error`} className="text-sm text-danger error-icon">
              {errors.instagramHandle}
            </p>
          )}
        </div>

        {/* The label (Body/S Strong) and its line on the left, a 44 × 24 switch on the right (orange when on). A
            checkbox drawn as a switch. */}
        <div className="mt-3 flex flex-col gap-1">
          <div className="flex items-start justify-between gap-4">
            <div className="flex min-w-0 flex-col">
              <label htmlFor={fieldId("profileVisible")} className="body-s font-semibold">
                Show my profile to other members
              </label>
              <p id="member-visible-hint" className="text-xs leading-4 text-muted">
                When on, other members can open your profile from Who&rsquo;s Going lists and see your bio, Instagram,
                photo and upcoming events. Your email isn&rsquo;t shown.
              </p>
            </div>
            <input
              id={fieldId("profileVisible")}
              type="checkbox"
              checked={values.profileVisible}
              onChange={(e) => edit("profileVisible", e.target.checked)}
              aria-describedby={describedBy("profileVisible", "member-visible-hint")}
              aria-invalid={errors.profileVisible ? true : undefined}
              data-switch=""
              className="relative mt-1 h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-muted before:absolute before:top-0.5 before:left-0.5 before:size-5 before:rounded-full before:bg-paper before:content-[''] checked:bg-signal checked:before:translate-x-5 after:absolute after:-inset-2.5 after:content-[''] motion-safe:before:transition-transform motion-safe:before:duration-200"
            />
          </div>
          {errors.profileVisible && (
            <p id={`${fieldId("profileVisible")}-error`} className="text-sm text-danger error-icon">
              {errors.profileVisible}
            </p>
          )}
        </div>

        <div className="mt-3 flex flex-col items-start">
          {/* `busy` (aria-disabled), not `disabled`, with nothing to save as well as while saving: focus stays on
              the button through a save and after it, when there's nothing left to save. */}
          <Button type="submit" variant="solid" size="sm" busy={saving || !changed} className="min-h-11 w-full sm:w-auto">
            {saving ? "Saving…" : "Save changes"}
          </Button>
          {error && (
            <div className="pt-3">
              <ActionErrorNotice message={error} returnTo={returnTo} />
            </div>
          )}
          {/* Always mounted so the result is announced when it appears. */}
          <div role="status">
            {saved && (
              <div className="pt-3">
                <Notice>{saved}</Notice>
              </div>
            )}
          </div>
          {showMemberPageLink && memberPageHref && (
            <Link
              href={memberPageHref}
              className="mt-1 inline-flex min-h-11 items-center text-sm underline underline-offset-4 hover:decoration-2"
            >
              See your profile as members see it
            </Link>
          )}
        </div>
      </form>
    </div>
  );
}
