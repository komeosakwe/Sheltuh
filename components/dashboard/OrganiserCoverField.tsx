"use client";

import { useEffect, useRef, useState } from "react";
import { DotsLoader } from "@/components/brand/DotsMark";
import { LOGO_TYPES, logoErrorMessage, logoFileError } from "@/components/dashboard/organiser-image-upload";
import { Button, buttonClass } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { ApiError } from "@/lib/api/client";
import { getMyCoverChoices, pickLibraryCover, type LibraryCover } from "@/lib/api/cover-library";
import { deleteOrganiserCover, uploadOrganiserCover } from "@/lib/api/organisers";
import type { OrganiserRecord } from "@/lib/api/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { COVER_WIDTH_PX, prepareCoverImage } from "@/lib/image";

const RETURN_TO = "/dashboard/profile";
const countFormatter = new Intl.NumberFormat("en-AU");

/**
 * What to say when a cover upload or removal fails: the logo's words
 * (logoErrorMessage) where they're the same, the cover's own otherwise.
 */
export function coverErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    switch (err.status) {
      case 400:
        return err.fieldErrors?.cover ?? "We couldn’t use that file. Choose a JPEG, PNG or WebP image.";
      case 403:
        return "Only approved organisers can add a cover photo. Reload the page to check your profile’s status.";
      case 409:
        return "Your organiser profile changed while the cover photo was uploading, so it wasn’t saved. Reload the page to check its status.";
      case 413:
        return "That image is over 4 MB, even after shrinking it. Choose a smaller one.";
      case 429:
        return "You’ve changed your cover photo a lot today. Try again tomorrow.";
    }
  }
  return logoErrorMessage(err, fallback);
}

/** The warning after saving a cover narrower than the stored 2240 px (it's enlarged, so it may look soft). */
export function narrowCoverWarning(width: number): string {
  return `Saved. This photo is ${countFormatter.format(width)} px wide where we crop it, so it’s enlarged to ${countFormatter.format(
    COVER_WIDTH_PX,
  )} px and may look soft on large screens. For a sharper cover, choose one at least ${countFormatter.format(COVER_WIDTH_PX)} px wide.`;
}

type Busy = { kind: "upload"; preview: string } | { kind: "remove" } | { kind: "pick"; id: string } | null;

/**
 * An approved organiser's cover photo (docs/design/organiser-profile.md
 * §5.8), saved as soon as it's chosen, like the logo (OrganiserLogoField): a
 * 7:2 preview (the stored cover, the chosen one while it uploads, or a
 * placeholder), a file picker styled as a button and Remove. The chosen image is cropped in the
 * browser as the server will (lib/image.ts prepareCoverImage); if its crop is
 * narrower than 2240 px, a note after saving says it's been enlarged.
 * Requests are made only as the account that was signed in when it mounted
 * (useAccountOwner): if someone else has signed in since (another tab), the
 * upload or removal is refused, never sent as them.
 */
export default function OrganiserCoverField({ organiser }: { organiser: OrganiserRecord }) {
  const { otherAccount, getOwnerToken } = useAccountOwner();
  const getToken = useAuth().getAccessToken;
  const inputRef = useRef<HTMLInputElement>(null);
  const [cover, setCover] = useState({ url: organiser.coverUrl, smallUrl: organiser.coverSmallUrl });
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [narrowWidth, setNarrowWidth] = useState<number | null>(null);
  const [status, setStatus] = useState("");
  // The banner library (shown only when it has something to pick) and which one theirs is.
  const [choices, setChoices] = useState<LibraryCover[]>([]);
  const [chosenId, setChosenId] = useState<string | null>(null);
  // After a pick its button is replaced by "Your banner now": focus goes there.
  const focusChosen = useRef(false);
  useEffect(() => {
    if (!focusChosen.current || !chosenId) return;
    focusChosen.current = false;
    document.getElementById(`cover-library-chosen-${chosenId}`)?.focus();
  }, [chosenId]);

  useEffect(() => {
    let cancelled = false;
    // A read: the signed-in account's own choices (every write still goes as the owner, getOwnerToken).
    getMyCoverChoices(getToken).then(
      (loaded) => {
        if (cancelled) return;
        setChoices(loaded.items);
        setChosenId(loaded.chosenId);
      },
      // No library (not set up, offline, the demo): the picker just isn't shown.
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [getToken]);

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
    setNarrowWidth(null);
    setStatus("");
    const invalid = logoFileError(file);
    if (invalid) {
      setError(invalid);
      return;
    }
    if (otherAccount) {
      // Signed in as someone else now (another tab): refused, never sent as them.
      setError(SESSION_EXPIRED_MESSAGE);
      return;
    }
    setBusy({ kind: "upload", preview: URL.createObjectURL(file) });
    setStatus("Uploading your cover photo…");
    try {
      const prepared = await prepareCoverImage(file);
      const updated = await uploadOrganiserCover(prepared.image, getOwnerToken);
      setCover({ url: updated.coverUrl, smallUrl: updated.coverSmallUrl });
      setChosenId(null);
      const narrow = prepared.width !== null && prepared.width < COVER_WIDTH_PX ? prepared.width : null;
      setNarrowWidth(narrow);
      setStatus(
        `Cover photo saved. It’s on your public profile now.${
          narrow === null ? "" : " It’s been enlarged, so it may look soft on large screens."
        }`,
      );
    } catch (err) {
      setError(coverErrorMessage(err, "Couldn’t upload that cover photo. Try again."));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    if (busy) return;
    setError(null);
    setNarrowWidth(null);
    setStatus("");
    if (otherAccount) {
      // Signed in as someone else now (another tab): refused, never sent as them.
      setError(SESSION_EXPIRED_MESSAGE);
      return;
    }
    setBusy({ kind: "remove" });
    setStatus("Removing your cover photo…");
    try {
      const updated = await deleteOrganiserCover(getOwnerToken);
      setCover({ url: updated.coverUrl, smallUrl: updated.coverSmallUrl });
      setChosenId(null);
      setStatus("Cover photo removed.");
      // The Remove button has gone: focus goes back to the picker.
      inputRef.current?.focus();
    } catch (err) {
      setError(coverErrorMessage(err, "Couldn’t remove your cover photo. Try again."));
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  async function pickBanner(banner: LibraryCover) {
    if (busy || banner.id === chosenId) return;
    setError(null);
    setNarrowWidth(null);
    setStatus("");
    if (otherAccount) {
      // Signed in as someone else now (another tab): refused, never sent as them.
      setError(SESSION_EXPIRED_MESSAGE);
      return;
    }
    setBusy({ kind: "pick", id: banner.id });
    setStatus(`Saving “${banner.name}” as your banner…`);
    try {
      const updated = await pickLibraryCover(banner.id, getOwnerToken);
      setCover({ url: updated.coverUrl, smallUrl: updated.coverSmallUrl });
      focusChosen.current = true;
      setChosenId(banner.id);
      setStatus(`“${banner.name}” is your banner now. It’s on your public profile.`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        // Taken out of the library meanwhile.
        setChoices((list) => list.filter((item) => item.id !== banner.id));
        setError(err.message);
      } else {
        setError(coverErrorMessage(err, "Couldn’t save that banner. Try again."));
      }
      setStatus("");
    } finally {
      setBusy(null);
    }
  }

  const shownUrl = cover.smallUrl ?? cover.url;
  const hasCover = Boolean(cover.url);
  const loadFailed = Boolean(shownUrl) && failedUrl === shownUrl;

  return (
    <div id="cover" data-organiser-cover-field="" className="flex flex-col gap-3">
      {/* Busy while it uploads or removes; the status line is outside it, so its progress is still announced. */}
      <div data-organiser-cover-body="" className="flex flex-col gap-3" aria-busy={busy ? true : undefined}>
        <p id="organiser-cover-title" className="eyebrow text-muted">
          Cover photo (optional)
        </p>
        <div className="relative aspect-7/2 w-full max-w-2xl overflow-hidden rounded-card bg-surface">
          {busy?.kind === "upload" ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local object URL preview of the chosen file
            <img
              src={busy.preview}
              alt="Your new cover photo, uploading"
              className="size-full object-cover object-center opacity-60"
            />
          ) : shownUrl && !loadFailed ? (
            // eslint-disable-next-line @next/next/no-img-element -- a same-origin API image (1120 px, versioned)
            <img
              src={shownUrl}
              alt="Your cover photo"
              width={1120}
              height={320}
              decoding="async"
              onError={() => setFailedUrl(shownUrl)}
              className="size-full object-cover object-center"
            />
          ) : (
            <span className="flex size-full items-center justify-center px-2 text-center text-xs text-muted">
              {loadFailed ? "Couldn’t show your cover photo" : "No cover photo yet"}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            id="organiser-cover"
            type="file"
            accept={LOGO_TYPES.join(",")}
            // Not disabled while busy (that would drop focus from it): a pick then is ignored.
            aria-disabled={busy ? true : undefined}
            onChange={(e) => pick(e.target.files?.[0])}
            aria-labelledby="organiser-cover-title organiser-cover-pick"
            aria-describedby="organiser-cover-hint"
            className="peer sr-only"
          />
          <label
            id="organiser-cover-pick"
            htmlFor="organiser-cover"
            className={buttonClass(
              "outline",
              "md",
              `min-h-11 cursor-pointer max-sm:w-full peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-foreground ${
                busy ? "pointer-events-none border-surface-border bg-surface text-muted" : ""
              }`,
            )}
          >
            {hasCover ? "Change cover photo" : "Choose a cover photo"}
          </label>
          {hasCover && busy?.kind !== "upload" && (
            <Button
              variant="outline"
              size="md"
              busy={busy?.kind === "remove"}
              onClick={remove}
              className="min-h-11 max-sm:w-full"
            >
              {busy?.kind === "remove" ? "Removing…" : "Remove cover photo"}
            </Button>
          )}
        </div>
        <p id="organiser-cover-hint" className="max-w-xl text-xs text-muted">
          JPEG, PNG or WebP, cropped to a wide 7:2 strip. 2240 &times; 640 px or larger looks sharpest. Large screens
          show only the middle, so keep faces and words away from the top and bottom. Camera and location data is
          removed. Only upload a photo you have the rights to use.
        </p>
        {choices.length > 0 && (
          <CoverLibraryPicker choices={choices} chosenId={chosenId} busy={busy} onPick={(banner) => void pickBanner(banner)} />
        )}
        {busy?.kind === "upload" && <DotsLoader label="Uploading" />}
        {narrowWidth !== null && <Notice tone="info">{narrowCoverWarning(narrowWidth)}</Notice>}
        {error && <ActionErrorNotice message={error} returnTo={RETURN_TO} />}
      </div>
      <p role="status" className="sr-only">
        {status}
      </p>
    </div>
  );
}

/**
 * The banner library under the upload (shown only when it has banners): each
 * banner with its name and a "Use this banner" button, or "Your banner now"
 * for the one theirs is a copy of. Picking saves at once, as an upload does.
 */
export function CoverLibraryPicker({
  choices,
  chosenId,
  busy,
  onPick,
}: {
  choices: LibraryCover[];
  chosenId: string | null;
  busy: Busy;
  onPick: (banner: LibraryCover) => void;
}) {
  return (
    <section aria-labelledby="cover-library-title" data-cover-library="" className="flex max-w-2xl flex-col gap-3 pt-2">
      <h3 id="cover-library-title" className="eyebrow text-muted">
        Or choose one of our banners
      </h3>
      <ul className="grid gap-4 sm:grid-cols-2">
        {choices.map((banner) => {
          const chosen = banner.id === chosenId;
          const saving = busy?.kind === "pick" && busy.id === banner.id;
          return (
            <li key={banner.id} className="flex flex-col gap-2" data-chosen={chosen ? "" : undefined}>
              <div
                className={`aspect-7/2 w-full overflow-hidden rounded-control bg-surface ${
                  chosen ? "outline-3 outline-offset-2 outline-foreground" : ""
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a same-origin API image (1120 px, versioned) */}
                <img
                  src={banner.smallUrl}
                  alt={banner.altText}
                  width={1120}
                  height={320}
                  loading="lazy"
                  decoding="async"
                  className="size-full object-cover object-center"
                />
              </div>
              <p id={`cover-library-${banner.id}`} className="text-sm font-medium break-words">
                {banner.name}
              </p>
              {chosen ? (
                <p id={`cover-library-chosen-${banner.id}`} tabIndex={-1} className="text-sm font-semibold outline-offset-2">
                  <span aria-hidden="true">✓ </span>
                  Your banner now
                </p>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  aria-describedby={`cover-library-${banner.id}`}
                  busy={busy !== null}
                  onClick={() => onPick(banner)}
                  className="min-h-11 self-start max-sm:w-full"
                >
                  {saving ? "Saving…" : "Use this banner"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
