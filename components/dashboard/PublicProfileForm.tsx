"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import InlineReauth, { signedInAgainMessage } from "@/components/auth/InlineReauth";
import FeaturedVideoField, {
  featuredVideoChanged,
  featuredVideoInitial,
  featuredVideoUrlError,
} from "@/components/organisers/FeaturedVideoField";
import FormattingToolbar, {
  FORMATTING_MARKERS_HINT,
  formattingShortcutsHint,
  useTextFormatting,
} from "@/components/dashboard/FormattingToolbar";
import SocialHandleFields from "@/components/organisers/SocialHandleFields";
import { DashButton } from "@/components/dashboard/ui/DashButton";
import { dashInputClass } from "@/components/dashboard/ui/DashField";
import { Button } from "@/components/ui/Button";
import { fieldClass } from "@/components/ui/Field";
import FormattedText from "@/components/ui/FormattedText";
import { ApiError } from "@/lib/api/client";
import { updateOrganiserProfile, type OrganiserProfileInput } from "@/lib/api/organisers";
import type { OrganiserRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { announceOrganiserChange } from "@/lib/auth/useOrganiser";
import { hasFormatting } from "@/lib/formatted-text";
import {
  MAX_BIO_LENGTH,
  SOCIAL_HANDLE_FIELDS,
  socialHandleValuesOf,
  socialHandlesForRequest,
  websiteUrlError,
  type SocialHandleField,
  type SocialHandleValues,
} from "@/lib/organiser-profile";

const ID_PREFIX = "profile";

function fieldIdIn(prefix: string, field: string) {
  return `${prefix}-${field}`;
}
/**
 * Which part of the profile a form edits: everything (the default), or one of the two halves the Settings page
 * splits it into (Latte's Settings 434:7610): `about` (the Organiser profile card's About and Save changes) and
 * `links` (the website, social links and featured video, in the Public profile card). Each sends only its own fields.
 */
export type ProfileFormSection = "all" | "about" | "links";
type ProfileField = "description" | "websiteUrl" | SocialHandleField | "featuredVideoUrl";
/** Form order, for moving focus to the first field with an error. */
const FIELD_ORDER: readonly ProfileField[] = [
  "description",
  "websiteUrl",
  ...SOCIAL_HANDLE_FIELDS.map((f) => f.field),
  "featuredVideoUrl",
];

function handlesOf(record: OrganiserRecord): SocialHandleValues {
  return socialHandleValuesOf(record);
}

const countFormatter = new Intl.NumberFormat("en-AU");
/** The bio's count shows once this share of the limit (or less) is left: 200 of 2,000. */
const BIO_COUNT_FROM_SHARE_LEFT = 0.1;
/** How long the status line stays empty before a repeated message, so it's announced again. */
const REANNOUNCE_DELAY_MS = 100;

/** "1 character", "1,995 characters". */
function characters(count: number) {
  return `${countFormatter.format(count)} ${count === 1 ? "character" : "characters"}`;
}

interface Props {
  organiser: OrganiserRecord;
  /** Called with the saved record after a successful save. */
  onSaved?: (record: OrganiserRecord) => void;
  section?: ProfileFormSection;
}

/**
 * An approved organiser's public profile: bio, website, social handles and a
 * featured video. Saved straight away (no new review). Only the fields that
 * changed are sent; a blank website, handle or video clears it.
 */
export default function PublicProfileForm({ organiser, onSaved, section = "all" }: Props) {
  const withAbout = section !== "links";
  const withLinks = section !== "about";
  const idPrefix = section === "all" ? ID_PREFIX : `${ID_PREFIX}-${section}`;
  const fieldId = (field: ProfileField) => fieldIdIn(idPrefix, field);
  // The Settings page's look (Dash / Field, Dash / Button) for its halves; the original look for the whole form.
  const dash = section !== "all";
  const inputClass = dash ? dashInputClass : fieldClass;
  // About is a Settings field (Mono/S); the links keep the social fields' own label style beside them.
  const labelClass = section === "about" ? "dash-mono-s text-muted" : "text-sm font-medium text-foreground";
  // As in the application form: an expired-session recovery may only resume
  // as the account that was editing, and nothing is saved as anyone else
  // (the save's token is bound to that account: getOwnerToken).
  const { owner, otherAccount, getOwnerToken } = useAccountOwner();
  const [saved, setSaved] = useState(organiser);
  const [description, setDescription] = useState(organiser.description);
  const [websiteUrl, setWebsiteUrl] = useState(organiser.websiteUrl ?? "");
  const [handles, setHandles] = useState<SocialHandleValues>(() => handlesOf(organiser));
  const [video, setVideo] = useState(() => featuredVideoInitial(organiser.featuredVideo));
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const focusFirstError = useRef(false);
  const saveRef = useRef<HTMLButtonElement>(null);
  const statusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const descriptionFormatting = useTextFormatting(descriptionRef, changeDescription);

  useEffect(() => {
    const timer = statusTimer;
    return () => clearTimeout(timer.current);
  }, []);

  // After a failed save, once the error messages are rendered (and wired to
  // their fields), move focus to the first field that has one.
  useEffect(() => {
    if (!focusFirstError.current) return;
    focusFirstError.current = false;
    const first = FIELD_ORDER.find((field) => errors[field]);
    if (first) document.getElementById(fieldIdIn(idPrefix, first))?.focus();
  }, [errors, idPrefix]);

  /** Sets the status line, cancelling any message still waiting to be shown. */
  function showStatus(message: string | null) {
    clearTimeout(statusTimer.current);
    setStatus(message);
  }

  /**
   * Empties the status line, then fills it a moment later: a live region only
   * speaks when its text changes, so "No changes to save." twice in a row
   * would otherwise be heard once.
   */
  function announce(message: string) {
    showStatus(null);
    statusTimer.current = setTimeout(() => setStatus(message), REANNOUNCE_DELAY_MS);
  }

  function edited() {
    showStatus(null);
  }

  function changeDescription(value: string) {
    setDescription(value);
    edited();
  }

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    if (withAbout) {
      if (!description.trim()) next.description = "Enter a bio.";
      else if (description.length > MAX_BIO_LENGTH) {
        next.description = `Your bio must be ${countFormatter.format(MAX_BIO_LENGTH)} characters or fewer.`;
      }
    }
    if (!withLinks) return next;
    // The saved website, left as it is, is fine even from before the https rule.
    const websiteError = websiteUrlError(websiteUrl, saved.websiteUrl);
    if (websiteError) next.websiteUrl = websiteError;
    const videoError = featuredVideoUrlError(video);
    if (videoError) next.featuredVideoUrl = videoError;
    return next;
  }

  /** Only what differs from the last saved profile. */
  function changes(): OrganiserProfileInput {
    const input: OrganiserProfileInput = {};
    const nextDescription = description.trim();
    if (withAbout && nextDescription !== saved.description) input.description = nextDescription;
    if (!withLinks) return input;
    const nextWebsite = websiteUrl.trim() || null;
    if (nextWebsite !== (saved.websiteUrl ?? null)) input.websiteUrl = nextWebsite;
    const nextHandles = socialHandlesForRequest(handles);
    for (const { field } of SOCIAL_HANDLE_FIELDS) {
      if (nextHandles[field] !== (saved[field] ?? null)) input[field] = nextHandles[field];
    }
    if (featuredVideoChanged(video, saved.featuredVideo)) input.featuredVideoUrl = video.trim() || null;
    return input;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    showStatus(null);
    setSubmitError(null);
    setSessionExpired(false);

    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      focusFirstError.current = true;
      setSubmitError("Please fix the highlighted fields.");
      return;
    }

    const input = changes();
    if (Object.keys(input).length === 0) {
      announce("No changes to save.");
      return;
    }

    if (otherAccount) {
      // Someone else is signed in by now (another tab): the recovery below takes only this account.
      setSessionExpired(true);
      setSubmitError(new SessionExpiredError().message);
      return;
    }

    setSaving(true);
    try {
      const record = await updateOrganiserProfile(input, getOwnerToken);
      setSaved(record);
      // Show what was stored (e.g. a handle typed with '@' comes back without it).
      setDescription(record.description);
      setWebsiteUrl(record.websiteUrl ?? "");
      setHandles(handlesOf(record));
      setVideo(featuredVideoInitial(record.featuredVideo));
      showStatus("Profile saved. It's live on your public profile now.");
      onSaved?.(record);
      announceOrganiserChange(record);
    } catch (err) {
      // Nothing typed is cleared on a failure.
      if (err instanceof SessionExpiredError) {
        setSessionExpired(true);
        setSubmitError(err.message);
        return;
      }
      if (err instanceof ApiError && err.fieldErrors) {
        focusFirstError.current = true;
        setErrors(err.fieldErrors);
      }
      setSubmitError(err instanceof Error ? err.message : "Couldn't save your profile.");
    } finally {
      setSaving(false);
    }
  }

  const remaining = MAX_BIO_LENGTH - description.length;
  // The count shows (and is read with the field) only near the limit, or over it.
  const nearLimit = remaining <= MAX_BIO_LENGTH * BIO_COUNT_FROM_SHARE_LEFT;
  const descriptionError = errors.description;
  const websiteError = errors.websiteUrl;

  return (
    <form onSubmit={handleSubmit} className={`flex flex-col ${dash ? "gap-4" : "gap-6"}`} noValidate>
      {withAbout && (
        <div className={`flex flex-col ${dash ? "gap-2" : "gap-1"}`}>
          {dash ? (
            // Settings' "About" (Mono/S, text/secondary); required, which the field itself says (aria-required).
            <label htmlFor={fieldId("description")} className={labelClass}>
              About
            </label>
          ) : (
            <label htmlFor={fieldId("description")} className={labelClass}>
              Bio <span className="font-normal text-muted">(required)</span>
            </label>
          )}
          {/* Bold, italic and underline, stored as markers in the text (lib/formatted-text.ts). On Settings it's under the
              field, so the label sits straight over it as drawn. */}
          {!dash && <FormattingToolbar controls={fieldId("description")} formatting={descriptionFormatting} />}
          <textarea
            ref={descriptionRef}
            id={fieldId("description")}
            rows={dash ? 1 : 6}
            aria-required={dash ? true : undefined}
            value={description}
            onChange={(e) => changeDescription(e.target.value)}
            onKeyDown={descriptionFormatting.onKeyDown}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={[
              `${fieldId("description")}-hint`,
              nearLimit && `${fieldId("description")}-count`,
              descriptionError && `${fieldId("description")}-error`,
            ]
              .filter(Boolean)
              .join(" ")}
            className={dash ? `${inputClass} field-sizing-content resize-none` : inputClass}
          />
          {/* The error first, straight under the field, so nothing below can push it out of view. */}
          {descriptionError && (
            <p id={`${fieldId("description")}-error`} className="text-sm text-danger error-icon">
              {descriptionError}
            </p>
          )}
          {dash && <FormattingToolbar controls={fieldId("description")} formatting={descriptionFormatting} />}
          <p id={`${fieldId("description")}-hint`} className="text-xs text-muted">
            <span className="sr-only">{formattingShortcutsHint(descriptionFormatting.apple)} </span>
            {FORMATTING_MARKERS_HINT}
          </p>
          {nearLimit && (
            <p
              id={`${fieldId("description")}-count`}
              className={`text-xs tabular-nums ${remaining < 0 ? "text-danger" : "text-muted"}`}
            >
              {remaining >= 0
                ? `${characters(remaining)} left`
                : `${characters(-remaining)} too many`}
            </p>
          )}
          {/* What the formatting looks like, once there is some: closed until asked for, so it never pushes the form down. */}
          {hasFormatting(description) && (
            <>
              <button
                type="button"
                aria-expanded={previewOpen}
                aria-controls={`${fieldId("description")}-preview`}
                onClick={() => setPreviewOpen((open) => !open)}
                className="inline-flex min-h-11 w-fit items-center text-sm text-foreground underline underline-offset-4 hover:decoration-2"
              >
                {previewOpen ? "Hide preview" : "Show preview"}
              </button>
              <div
                id={`${fieldId("description")}-preview`}
                hidden={!previewOpen}
                data-bio-preview=""
                className="border-l border-surface-border pl-3"
              >
                <p className="body-s break-words whitespace-pre-line">
                  <FormattedText text={description} />
                </p>
              </div>
            </>
          )}
        </div>
      )}

      {withLinks && (
      <>
        <div className={`flex flex-col ${dash ? "gap-2" : "gap-1"}`}>
          <label htmlFor={fieldId("websiteUrl")} className={labelClass}>
            Website (optional)
          </label>
          <input
            id={fieldId("websiteUrl")}
            name="websiteUrl"
            type="url"
            inputMode="url"
            autoComplete="url"
            value={websiteUrl}
            onChange={(e) => {
              setWebsiteUrl(e.target.value);
              edited();
            }}
            placeholder="https://"
            aria-invalid={websiteError ? true : undefined}
            aria-describedby={websiteError ? `${fieldId("websiteUrl")}-error` : undefined}
            className={inputClass}
          />
          {websiteError && (
            <p id={`${fieldId("websiteUrl")}-error`} className="text-sm text-danger error-icon">
              {websiteError}
            </p>
          )}
        </div>

        <fieldset
          id={dash ? undefined : "social-links"}
          className={`flex flex-col gap-4 ${dash ? "" : "border-t border-foreground pt-5"}`.trim()}
          aria-describedby={`${idPrefix}-social-note`}
        >
          <legend className={dash ? "dash-h4 mb-2" : "font-heading text-xl leading-6"}>Social links</legend>
          <p id={`${idPrefix}-social-note`} className={dash ? "dash-body-s text-muted" : "text-sm text-muted"}>
            All optional. Shown on your profile and your event pages.
          </p>
          <SocialHandleFields
            idPrefix={idPrefix}
            values={handles}
            errors={errors}
            onChange={(field, value) => {
              setHandles((prev) => ({ ...prev, [field]: value }));
              edited();
            }}
            inputClassName={inputClass}
          />
        </fieldset>

        <FeaturedVideoField
          id={fieldId("featuredVideoUrl")}
          value={video}
          onChange={(value) => {
            setVideo(value);
            edited();
          }}
          error={errors.featuredVideoUrl}
          labelClassName={labelClass}
          inputClassName={inputClass}
        />
      </>
      )}

      {submitError && sessionExpired && (
        <div role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
          <p>{submitError}</p>
          <InlineReauth
            expectedAccount={owner}
            onSignedIn={() => {
              setSessionExpired(false);
              setSubmitError(null);
              showStatus(signedInAgainMessage("save"));
              saveRef.current?.focus();
            }}
          />
        </div>
      )}
      {submitError && !sessionExpired && (
        <p role="alert" className="text-sm text-danger error-icon">
          {submitError}
        </p>
      )}

      {/* Always rendered (and never display:none, which would take it out of the
          accessibility tree), so the result of a save is announced when it
          changes. Empty, it's collapsed to nothing visually. */}
      <p role="status" className="text-sm text-foreground empty:sr-only">
        {status}
      </p>

      {dash ? (
        // Settings' Save changes: the Dark Dash button (Label/Tag, 40px), 44px tall on touch screens.
        <DashButton ref={saveRef} type="submit" variant="dark" busy={saving} className="w-fit pointer-coarse:min-h-11">
          {saving ? "Saving…" : section === "about" ? "Save changes" : "Save links"}
        </DashButton>
      ) : (
        <Button ref={saveRef} type="submit" size="lg" busy={saving} className="w-fit">
          {saving ? "Saving…" : "Save profile"}
        </Button>
      )}
    </form>
  );
}
