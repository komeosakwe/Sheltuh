"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { DotsLoader } from "@/components/brand/DotsMark";
import { Button, buttonClass } from "@/components/ui/Button";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { deleteOrganiserLogo, uploadOrganiserLogo } from "@/lib/api/organisers";
import type { OrganiserRecord } from "@/lib/api/types";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { announceOrganiserChange } from "@/lib/auth/useOrganiser";
import { prepareEventImage } from "@/lib/image";
import { LOGO_TYPES, logoErrorMessage, logoFileError } from "./organiser-image-upload";

type Busy = { kind: "upload"; preview: string } | { kind: "remove" } | null;

/**
 * The field's title: a profile picture (their logo, or a photo) is required to publish events
 * (lib/server/logo-refusal.ts). "Required" isn't in it: the picker's native `required` says so (while there's none),
 * and LOGO_REQUIRED_HINT says it on screen.
 */
export const LOGO_FIELD_TITLE = "Profile picture or logo";
/** What it's needed for, said under the field while there's none. */
export const LOGO_REQUIRED_HINT = "Every host needs one. You can’t use your dashboard or publish an event without it.";
/** The field's file picker (focused by a form that asks for the picture: the join flow's picture step, the event editor). */
export const LOGO_PICKER_ID = "organiser-logo";
/** The field's own id: the target of every "Add logo" link (ADD_LOGO_HREF, `/dashboard/profile#logo`). */
const FIELD_ID = "logo";
/** Said in place of the "Sign in" link where the page signs in again itself (`onSessionExpired`: the event editor). */
export const LOGO_SIGN_IN_IN_PLACE = "Your session has expired. Sign in again with the form above, then choose your picture again.";

/**
 * Focuses the field's picker and scrolls the whole field into the middle of the screen (the picker itself is visually
 * hidden, so scrolling to it alone could leave the preview and the error off screen). False if it isn't on the page.
 */
export function focusLogoPicker(): boolean {
  const picker = document.getElementById(LOGO_PICKER_ID);
  if (!picker) return false;
  picker.focus({ preventScroll: true });
  // Not in every test DOM: then focus alone.
  (picker.closest("[data-organiser-logo-field]") ?? picker).scrollIntoView?.({ block: "center" });
  return true;
}

/**
 * An approved organiser's profile picture (their logo), required to publish
 * events (the API refuses a publish or submit without one: `logo_required`),
 * saved as soon as it's chosen (no review, like the bio): a preview (the stored logo, or a placeholder), a file picker
 * styled as a button (the native input, visually hidden but focusable) and
 * Remove. A chosen image is checked, shrunk in the browser (lib/image.ts: at
 * most 1600 px and 2 MB), shown at once as a preview while it uploads, then
 * replaced by what the server stored (the whole image fitted on a white
 * square, with no metadata). The logo is public, so the stored one is a
 * plain image. Upload progress isn't measurable through the API client, so
 * "Uploading…" is said, not a percentage. Requests are made only as the
 * account that was signed in when it mounted (useAccountOwner): if someone
 * else has signed in since (another tab), the upload or removal is refused,
 * never sent as them. Used on the Profile page, the organiser link's picture
 * step, and in the event editor (so a picture is added without leaving an
 * unsaved event): only one at a time on a page (its ids are fixed). Opened
 * at `#logo` (ADD_LOGO_HREF), its picker is focused.
 */
export default function OrganiserLogoField({
  organiser,
  error: requiredError,
  onSaved,
  onBusyChange,
  onSessionExpired,
  sessionExpired = false,
  returnTo,
  unsavedWork = false,
  savedMessage = "Picture saved. It’s on your public profile now.",
}: {
  /**
   * The picture they have now, if any: what the field shows, and followed when it changes (the page learnt of a
   * new one, or of none); an upload or removal here shows its own result at once.
   */
  organiser: Pick<OrganiserRecord, "logoUrl">;
  /**
   * A form's own "it's required" error (the organiser link's picture step pressed Continue without one): shown under
   * the field, the picker marked invalid and described by it, while there's still no picture.
   */
  error?: string | null;
  /** The record after an upload or a removal (every useOrganiser on the page is told too: announceOrganiserChange). */
  onSaved?: (record: OrganiserRecord) => void;
  /** True while an upload or a removal is under way, false once it's over (or the field has gone). */
  onBusyChange?: (busy: boolean) => void;
  /**
   * The page signs in again in place (the event editor's InlineReauth, which keeps an unsaved event): an expired
   * session calls this, and the field says to sign in there, with no link away from the page.
   */
  onSessionExpired?: () => void;
  /** With `onSessionExpired`: the page's sign-in is showing. Once it's gone (signed in again), so is the field's note. */
  sessionExpired?: boolean;
  /** Where the "Sign in" link comes back to (without `onSessionExpired`); the current page, at this field, by default. */
  returnTo?: string;
  /** The page has work that a reload would lose (the event editor): advice to reload says to save it first. */
  unsavedWork?: boolean;
  /** The status once a picture is saved. */
  savedMessage?: string;
}) {
  const { otherAccount, getOwnerToken } = useAccountOwner();
  const inputRef = useRef<HTMLInputElement>(null);
  const [logoUrl, setLogoUrl] = useState(organiser.logoUrl);
  // The picture as the page last gave it: when that changes, the field follows (set while rendering: React renders
  // again at once).
  const [givenUrl, setGivenUrl] = useState(organiser.logoUrl);
  if (organiser.logoUrl !== givenUrl) {
    setGivenUrl(organiser.logoUrl);
    setLogoUrl(organiser.logoUrl);
  }
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  // `inPlace`: the expired-session note where the page signs in again itself (its own alert says it: this one doesn't).
  const [error, setError] = useState<{ message: string; returnTo: string; inPlace?: boolean } | null>(null);
  // The page's sign-in gone (signed in again): the note that pointed to it goes too (set while rendering).
  const [sawExpired, setSawExpired] = useState(sessionExpired);
  if (sessionExpired !== sawExpired) {
    setSawExpired(sessionExpired);
    if (!sessionExpired && error?.inPlace) setError(null);
  }
  const [status, setStatus] = useState("");

  // The page is told when an upload or removal starts, and when it's over (or the field unmounts mid-way).
  const isBusy = busy !== null;
  const reportBusy = useEffectEvent((value: boolean) => onBusyChange?.(value));
  useEffect(() => {
    if (!isBusy) return;
    reportBusy(true);
    return () => reportBusy(false);
  }, [isBusy]);

  // Opened at #logo (every "Add logo" link): the picker is focused, so the next key chooses a picture.
  useEffect(() => {
    function focusIfTargeted() {
      if (window.location.hash === `#${FIELD_ID}`) focusLogoPicker();
    }
    focusIfTargeted();
    window.addEventListener("hashchange", focusIfTargeted);
    return () => window.removeEventListener("hashchange", focusIfTargeted);
  }, []);

  /** A failure: shown under the field. An expired session, where the page signs in again itself, is handed to it. */
  function fail(message: string) {
    if (message === SESSION_EXPIRED_MESSAGE && onSessionExpired) {
      onSessionExpired();
      setError({ message: LOGO_SIGN_IN_IN_PLACE, returnTo: "", inPlace: true });
      return;
    }
    setError({ message, returnTo: returnTo ?? `${window.location.pathname}${window.location.search}#${FIELD_ID}` });
  }
  const reload = unsavedWork ? "Save your draft, then reload the page" : "Reload the page";

  // The local preview of a chosen image is an object URL: revoke it when it's replaced.
  const preview = busy?.kind === "upload" ? busy.preview : null;
  useEffect(() => {
    if (!preview) return;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  async function pick(file: File | undefined) {
    if (inputRef.current) inputRef.current.value = "";
    if (!file || busy) return;
    setError(null);
    setStatus("");
    const invalid = logoFileError(file);
    if (invalid) {
      fail(invalid);
      return;
    }
    if (otherAccount) {
      // Signed in as someone else now (another tab): refused, never sent as them.
      fail(SESSION_EXPIRED_MESSAGE);
      return;
    }
    setBusy({ kind: "upload", preview: URL.createObjectURL(file) });
    setStatus("Uploading your picture…");
    try {
      const image = await prepareEventImage(file);
      const updated = await uploadOrganiserLogo(image, getOwnerToken);
      setLogoUrl(updated.logoUrl);
      announceOrganiserChange(updated);
      onSaved?.(updated);
      setStatus(savedMessage);
    } catch (err) {
      fail(logoErrorMessage(err, "Couldn’t upload that picture. Try again.", reload));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (busy) return;
    setError(null);
    setStatus("");
    if (otherAccount) {
      // Signed in as someone else now (another tab): refused, never sent as them.
      fail(SESSION_EXPIRED_MESSAGE);
      return;
    }
    setBusy({ kind: "remove" });
    setStatus("Removing your picture…");
    try {
      const updated = await deleteOrganiserLogo(getOwnerToken);
      setLogoUrl(updated.logoUrl);
      announceOrganiserChange(updated);
      onSaved?.(updated);
      setStatus(`Picture removed. ${LOGO_REQUIRED_HINT}`);
      // The Remove button has gone: focus goes back to the picker.
      inputRef.current?.focus();
    } catch (err) {
      fail(logoErrorMessage(err, "Couldn’t remove your picture. Try again.", reload));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  const hasLogo = Boolean(logoUrl);
  const loadFailed = Boolean(logoUrl) && failedUrl === logoUrl;
  // The form's "required" error only while there's still none (an upload under way counts as one coming).
  const missingError = !hasLogo && busy?.kind !== "upload" && requiredError ? requiredError : null;
  const describedBy = [
    missingError && "organiser-logo-error",
    !hasLogo && "organiser-logo-required",
    "organiser-logo-hint",
  ]
    .filter(Boolean)
    .join(" ");

  // No aria-busy here: it would hold back the status and error below (the picker says it's busy: aria-disabled).
  return (
    <div id={FIELD_ID} data-organiser-logo-field="" className="flex flex-col gap-3">
      <p id="organiser-logo-title" className="eyebrow text-muted">
        {LOGO_FIELD_TITLE}
      </p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="relative flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-dot border border-foreground bg-paper sm:size-32">
          {busy?.kind === "upload" ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local object URL preview of the chosen file
            <img src={busy.preview} alt="Your new profile picture, uploading" className="size-full object-contain opacity-60" />
          ) : logoUrl && !loadFailed ? (
            // eslint-disable-next-line @next/next/no-img-element -- a same-origin API image (512 px, versioned)
            <img
              src={logoUrl}
              alt="Your profile picture"
              width={128}
              height={128}
              decoding="async"
              onError={() => setFailedUrl(logoUrl)}
              className="size-full object-contain"
            />
          ) : (
            // Not the logo itself (that's always on white): a token placeholder for either theme.
            <span className="flex size-full items-center justify-center bg-surface px-2 text-center text-xs text-muted">
              {loadFailed ? "Couldn’t show your picture" : "No picture yet"}
            </span>
          )}
        </div>
        <div className="flex flex-col items-start gap-3">
          <input
            ref={inputRef}
            id={LOGO_PICKER_ID}
            type="file"
            accept={LOGO_TYPES.join(",")}
            // Not disabled while busy (that would drop focus from it): a pick then is ignored.
            aria-disabled={busy ? true : undefined}
            onChange={(e) => pick(e.target.files?.[0])}
            aria-labelledby="organiser-logo-title organiser-logo-pick"
            aria-describedby={describedBy}
            // Required while there's none (a logo already saved isn't the input's value, so it's never "empty" then).
            required={!hasLogo}
            aria-invalid={missingError ? true : undefined}
            className="peer sr-only"
          />
          <label
            id="organiser-logo-pick"
            htmlFor={LOGO_PICKER_ID}
            className={buttonClass(
              "outline",
              "md",
              `min-h-11 cursor-pointer peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-foreground ${
                busy ? "pointer-events-none border-surface-border bg-surface text-muted" : ""
              }`,
            )}
          >
            {hasLogo ? "Change picture" : "Choose a picture"}
          </label>
          {missingError && (
            <p id="organiser-logo-error" data-logo-error="" className="max-w-sm text-sm text-danger">
              {missingError}
            </p>
          )}
          {!hasLogo && (
            <p id="organiser-logo-required" className="max-w-sm text-sm text-foreground">
              {LOGO_REQUIRED_HINT}
            </p>
          )}
          <p id="organiser-logo-hint" className="max-w-sm text-xs text-muted">
            JPEG, PNG or WebP, saved when you choose it. It&rsquo;s public, on your profile and event pages. Camera and
            location data is removed. Only upload a picture you have the rights to use.
          </p>
          {busy?.kind === "upload" && <DotsLoader label="Uploading" />}
          {hasLogo && busy?.kind !== "upload" && (
            <Button variant="outline" size="md" busy={busy?.kind === "remove"} onClick={remove} className="min-h-11">
              {busy?.kind === "remove" ? "Removing…" : "Remove picture"}
            </Button>
          )}
        </div>
      </div>
      {error && <ActionErrorNotice message={error.message} returnTo={error.returnTo} announce={!error.inPlace} />}
      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );
}
