"use client";

import { useEffect, useRef, useState } from "react";
import { DotsLoader } from "@/components/brand/DotsMark";
import { useAvatarObjectUrl } from "@/components/members/useAvatarObjectUrl";
import InitialsAvatar from "@/components/ui/InitialsAvatar";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { ApiError, type GetToken } from "@/lib/api/client";
import { deleteMyAvatar, uploadMyAvatar } from "@/lib/api/profiles";
import type { ProfileRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import type { ProfileChange } from "@/lib/auth/useProfile";

/** What the API takes (docs/architecture.md, "Member profiles": sniffed from the bytes, at most 5 MB). */
export const AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

/** Checked before anything is sent; the server checks again (and decides by the bytes, not the name). */
export function avatarFileError(file: File): string | null {
  if (!(AVATAR_TYPES as readonly string[]).includes(file.type)) return "Choose a JPEG, PNG or WebP photo.";
  if (file.size > MAX_AVATAR_BYTES) return "That photo is over 5 MB. Choose a smaller one.";
  if (file.size === 0) return "That file is empty. Choose another photo.";
  return null;
}

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof SessionExpiredError) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof ApiError && err.status === 413) return "That photo is over 5 MB. Choose a smaller one.";
  if (err instanceof ApiError && err.status === 429) return "You’ve changed your photo a lot today. Try again tomorrow.";
  if (err instanceof ApiError && (err.status === 0 || (err.status >= 400 && err.status < 500))) return err.message;
  return fallback;
}

/** The photo's part of a profile: saved on its own, so its replies change only this, and the form's never do. */
export function avatarOf({ hasAvatar, avatarUrl, avatarThumbUrl }: ProfileRecord) {
  return { hasAvatar, avatarUrl, avatarThumbUrl };
}

type Busy = { kind: "upload"; preview: string } | { kind: "remove" } | null;

/**
 * The member photo: a preview (the saved photo, fetched with the token, or
 * initials) with, beside it, "Change photo" in orange text (the native file
 * input's label: the input is visually hidden but focusable, so it works from
 * the keyboard and screen readers), Remove, and what the photo can be. A chosen photo is checked here (type and size), shown at once
 * as a preview while it uploads, then replaced by what the server stored (it
 * re-encodes it square and strips camera and location data). Upload progress
 * isn't measurable through the API client, so "Uploading…" is said, not a
 * percentage.
 */
export default function AvatarField({
  profile,
  getToken,
  onSaved,
  onMissing,
  returnTo,
}: {
  profile: ProfileRecord;
  getToken: GetToken;
  onSaved: (change: ProfileChange) => void;
  onMissing: () => void;
  /** Where a "Sign in" after an expired session comes back to. */
  returnTo: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  const saved = useAvatarObjectUrl(profile.hasAvatar ? profile.avatarUrl : undefined, getToken);
  const shown = busy?.kind === "upload" ? busy.preview : saved;

  // The local preview of a chosen photo is an object URL: revoke it when it's replaced.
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
    const invalid = avatarFileError(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    setBusy({ kind: "upload", preview: URL.createObjectURL(file) });
    setStatus("Uploading your photo…");
    try {
      const updated = await uploadMyAvatar(file, getToken);
      onSaved((current) => ({ ...current, ...avatarOf(updated) }));
      setStatus("Photo saved.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        onMissing();
        return;
      }
      setError(errorMessage(err, "Couldn’t upload that photo. Try again."));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (busy) return;
    setError(null);
    setBusy({ kind: "remove" });
    setStatus("Removing your photo…");
    try {
      await deleteMyAvatar(getToken);
      onSaved((current) => ({ ...current, hasAvatar: false, avatarUrl: undefined, avatarThumbUrl: undefined }));
      setStatus("Photo removed.");
      inputRef.current?.focus();
    } catch (err) {
      setError(errorMessage(err, "Couldn’t remove your photo. Try again."));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  const hasPhoto = Boolean(profile.hasAvatar);

  return (
    <div className="flex flex-col gap-2" aria-busy={busy ? true : undefined}>
      {/* The words go under the photo once large text leaves them less than 11rem beside it. */}
      <div className="flex flex-wrap items-center gap-4">
        <div className="relative size-16 shrink-0">
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local object URL (the photo needs the bearer token)
            <img
              src={shown}
              alt={busy?.kind === "upload" ? "Your new photo, uploading" : "Your profile photo"}
              className={`size-full rounded-full object-cover ${busy?.kind === "upload" ? "opacity-60" : ""}`}
            />
          ) : (
            <InitialsAvatar name={profile.displayName} size="setting" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 basis-44 flex-col gap-1">
          <p id="member-photo-title" className="sr-only">
            Photo (optional)
          </p>
          {/* Each action is a 44px target around a 20px line of text: the negative margins give the rest back to
              the layout, and the row gap keeps two wrapped lines' targets apart. The focus ring is on the words, so it
              doesn't cross the line below. */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-6">
            <input
              ref={inputRef}
              id="member-photo"
              type="file"
              accept={AVATAR_TYPES.join(",")}
              // Not disabled while busy (that would drop focus from it): a pick then is ignored.
              aria-disabled={busy ? true : undefined}
              onChange={(e) => pick(e.target.files?.[0])}
              aria-labelledby="member-photo-title member-photo-pick"
              aria-describedby="member-photo-hint"
              className="peer sr-only"
            />
            {/* Orange text as the account menu's Log out: --signal-text on white (4.8:1), the brand orange on
                Dark's black (6.18:1). */}
            <label
              id="member-photo-pick"
              htmlFor="member-photo"
              className={`body-s -my-3 inline-flex min-h-11 items-center font-semibold peer-focus-visible:*:outline-2 peer-focus-visible:*:outline-offset-2 peer-focus-visible:*:outline-foreground ${
                busy
                  ? "pointer-events-none text-muted"
                  : "cursor-pointer text-signal-text underline-offset-4 hover:underline dark:text-signal"
              }`}
            >
              <span>Change photo</span>
            </label>
            {busy?.kind === "upload" && <DotsLoader label="Uploading" />}
            {hasPhoto && busy?.kind !== "upload" && (
              // A quiet text action beside the picker; `remove` ignores a press while busy
              // (aria-disabled, not disabled, so focus stays on it).
              <button
                type="button"
                aria-disabled={busy?.kind === "remove" ? true : undefined}
                onClick={remove}
                className="group/remove body-s -my-3 inline-flex min-h-11 items-center underline-offset-4 hover:underline focus-visible:outline-none! aria-disabled:text-muted aria-disabled:no-underline"
              >
                <span className="group-focus-visible/remove:outline-2 group-focus-visible/remove:outline-offset-2 group-focus-visible/remove:outline-foreground">
                  {busy?.kind === "remove" ? "Removing…" : "Remove photo"}
                </span>
              </button>
            )}
          </div>
          <p id="member-photo-hint" className="text-xs leading-4 text-muted">
            JPEG, PNG or WebP · Max 5 MB. Camera and location data removed.
          </p>
        </div>
      </div>
      {error && <ActionErrorNotice message={error} returnTo={returnTo} />}
      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );
}
