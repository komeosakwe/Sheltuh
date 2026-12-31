"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import EventArt from "@/components/EventArt";
import EventFocusControl from "@/components/dashboard/EventFocusControl";
import { fetchPrivateEventImage } from "@/lib/api/events";
import type { GetToken } from "@/lib/api/client";
import { ImageError, prepareEventImage } from "@/lib/image";
import { POSTER_TOO_NARROW } from "@/lib/listing-requirements";
import type { BannerFit, EventPoster, ImageFocus } from "@/lib/types";
import { FORM_HINT, FORM_LABEL, TEXT_LINK } from "@/components/dashboard/editor/form-styles";

/** A photo whose preparation ended once publishing had started (`locked`): not taken. */
export const PHOTO_NOT_ADDED_WHILE_PUBLISHING =
  "That photo wasn\u2019t added: the event is being published. Choose it again if publishing doesn\u2019t go through.";

interface Props {
  getToken: GetToken;
  /** The event's saved photo, if it has one. */
  existingUrl?: string;
  /** A newly chosen (already downsized) image waiting to be saved with the event. */
  pending: Blob | null;
  onPendingChange: (image: Blob | null) => void;
  /** True when the organiser has chosen to remove the saved photo. */
  removed: boolean;
  onRemovedChange: (removed: boolean) => void;
  /** Where the photo's subject is (null: the middle). Saved with the photo. */
  focus: ImageFocus | null;
  onFocusChange: (focus: ImageFocus | null) => void;
  /** How the home page's featured banner shows the photo: cropped to fill (`crop`) or whole. Saved with the photo. */
  bannerFit: BannerFit;
  onBannerFitChange: (fit: BannerFit) => void;
  /**
   * While the event is being published: the photo, its focus and its fit can't change (publishing sends the ones
   * it started with, and a published event's photo can't be saved by the organiser afterwards). Choosing and
   * removing are off, and a photo still being prepared when it started isn't taken. Off again if it fails.
   */
  locked?: boolean;
  /**
   * Said where it's seen while publishing (the editor's status line, outside the step panels: this field's own
   * step is hidden then): a photo wasn't taken because publishing had started.
   */
  onLockedPick?: (message: string) => void;
  error?: string;
  /** The generated artwork the event shows until it has a photo (the same the public card shows). */
  poster: EventPoster;
  /** The event's title, for the artwork's initial. */
  title: string;
  /**
   * The photo as it'd show (an object URL: the new pick, or the saved one fetched with the owner's
   * token), or null when there's none. For the summary and the live preview, which share it.
   */
  onPreviewUrl?: (url: string | null) => void;
  /** Under the photo's button (the editor's "Add a short clip (optional)"). */
  children?: ReactNode;
  /**
   * The narrowest photo taken, in pixels (an organiser's poster: lib/listing-requirements.ts MIN_POSTER_WIDTH): a
   * narrower pick is refused here, before upload, and the hint says so. Unset: any width (an admin's). A photo already
   * saved is never refused.
   */
  minWidth?: number;
}

/** Photo picker for the event editor: preview, replace and remove. Upload happens when the event is saved. */
export default function EventImageField({
  getToken,
  existingUrl,
  pending,
  onPendingChange,
  removed,
  onRemovedChange,
  focus,
  onFocusChange,
  bannerFit,
  onBannerFitChange,
  locked = false,
  onLockedPick,
  error,
  poster,
  title,
  onPreviewUrl,
  children,
  minWidth,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  // `locked` as now, for a photo whose preparation (downsizing) ends after publishing started.
  const lockedNow = useRef(locked);
  useEffect(() => {
    lockedNow.current = locked;
  }, [locked]);
  const [pickError, setPickError] = useState<string | null>(null);
  const [pendingPreview, setPendingPreview] = useState<string | null>(null);
  const [existingPreview, setExistingPreview] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!pending) return;
    const url = URL.createObjectURL(pending);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- derived object URL, revoked in cleanup
    setPendingPreview(url);
    return () => {
      URL.revokeObjectURL(url);
      setPendingPreview(null);
    };
  }, [pending]);

  useEffect(() => {
    if (!existingUrl) return;
    let cancelled = false;
    let url: string | null = null;
    // A draft's photo is private, so it's fetched with the owner's token.
    fetchPrivateEventImage(existingUrl, getToken)
      .then((objectUrl) => {
        if (cancelled) URL.revokeObjectURL(objectUrl);
        else {
          url = objectUrl;
          setExistingPreview(objectUrl);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setExistingPreview(null);
          setFailedUrl(existingUrl);
        }
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [existingUrl, getToken]);

  async function handlePick(file: File | undefined) {
    setPickError(null);
    if (!file) return;
    try {
      const prepared = await prepareEventImage(file, minWidth ? { minWidth, narrowMessage: POSTER_TOO_NARROW } : {});
      if (lockedNow.current) {
        // Publishing started meanwhile: it goes with the photo it started with; this one isn't taken. Said here (for
        // when this step is shown again) and where it's seen now (onLockedPick).
        setPickError(PHOTO_NOT_ADDED_WHILE_PUBLISHING);
        onLockedPick?.(PHOTO_NOT_ADDED_WHILE_PUBLISHING);
      } else {
        onPendingChange(prepared);
        onRemovedChange(false);
        // The focus belongs to the photo it was set on.
        onFocusChange(null);
      }
    } catch (err) {
      setPickError(err instanceof ImageError ? err.message : "Couldn't read that image.");
    }
    if (inputRef.current) inputRef.current.value = "";
  }

  const shown = pending ? pendingPreview : existingUrl && !removed ? existingPreview : null;
  const hasImage = Boolean(pending) || Boolean(existingUrl && !removed);

  useEffect(() => {
    onPreviewUrl?.(shown);
  }, [shown, onPreviewUrl]);

  return (
    <div className="flex flex-col gap-4">
      {/* The card's title says Photo (frame 807:11955): the field's own name is for screen readers. */}
      <p id="event-image-title" className="sr-only">
        Event photo
      </p>
      <p id="event-image-hint" className={`${FORM_HINT} -mt-2`}>
        Landscape works best{minWidth ? `, at least ${minWidth} px wide` : ""}. JPEG, PNG or WebP — only use images you have
        the rights to.
      </p>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        {/* The photo (or the generated artwork it shows until there's one), 200 × 112, radius 8. A portrait photo is
            shown whole on black, as on the page. */}
        <div
          role={shown ? "img" : undefined}
          aria-label={shown ? "Event photo preview" : undefined}
          className="relative aspect-[276/160] w-full shrink-0 overflow-hidden rounded-control bg-surface sm:aspect-[200/112] sm:w-50"
        >
          {shown || !hasImage ? (
            <EventArt
              poster={poster}
              imageUrl={shown ?? undefined}
              imageFocus={focus}
              title={title.trim() || "Untitled event"}
              fit="auto"
              className="size-full"
            />
          ) : (
            <p className="flex size-full items-center justify-center px-3 text-center text-xs text-muted">
              {failedUrl === existingUrl ? "Couldn\u2019t load the preview" : "Loading\u2026"}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
          {/* The native picker, visually hidden but focusable (its focus ring shows on the label,
              styled as a button); named "Event photo, Choose a photo". */}
          <input
            ref={inputRef}
            id="event-image"
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handlePick(e.target.files?.[0])}
            disabled={locked}
            aria-labelledby="event-image-title event-image-pick"
            aria-describedby={pickError || error ? "event-image-hint event-image-error" : "event-image-hint"}
            aria-invalid={pickError || error ? true : undefined}
            className="peer sr-only"
          />
          <label
            id="event-image-pick"
            htmlFor="event-image"
            aria-disabled={locked || undefined}
            className="inline-flex h-12 cursor-pointer items-center justify-center rounded-control border-control border-foreground bg-background px-6 text-base leading-[1.3] font-medium tracking-[-0.0075em] text-foreground hover:bg-foreground hover:text-background peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
          >
            {hasImage ? "Change photo" : "Choose a photo"}
          </label>
          {!hasImage && <p className={FORM_HINT}>No photo yet. Artwork is generated.</p>}
          {children}
          {hasImage && (
            <button
              type="button"
              aria-disabled={locked || undefined}
              onClick={() => {
                if (locked) return;
                // When this button goes (no photo left), focus moves to Choose a photo rather than the page.
                const goes = !pending || !(existingUrl && !removed);
                if (pending) onPendingChange(null);
                else onRemovedChange(true);
                if (goes) inputRef.current?.focus();
              }}
              className={TEXT_LINK}
            >
              {pending ? "Discard new photo" : "Remove photo"}
            </button>
          )}
        </div>
      </div>
      {/* Where the photo is cropped round, and how the home banner shows it: not in the frames, kept one click away. */}
      {hasImage && (
        <details data-photo-options="" className="group/options">
          <summary className={`${TEXT_LINK} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
            Crop and home banner
          </summary>
          <div className="flex flex-col gap-4 pt-2">
      {shown && (
        <EventFocusControl
          imageUrl={shown}
          focus={focus}
          onChange={onFocusChange}
          disabled={locked}
          poster={poster}
          title={title.trim() || "Untitled event"}
        />
      )}
      {hasImage && (
        <div data-banner-fit="" className="flex flex-col gap-3 border-t border-surface-border pt-4">
          <p className={FORM_LABEL}>Home banner</p>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <div className="flex flex-col gap-1">
              <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
                <input
                  id="event-banner-fit"
                  type="checkbox"
                  checked={bannerFit === "whole"}
                  disabled={locked}
                  onChange={(e) => onBannerFitChange(e.target.checked ? "whole" : "crop")}
                  aria-describedby="event-banner-fit-hint"
                  className="mt-0.5 size-4 shrink-0"
                />
                Show the whole photo in the home banner
              </label>
              <p id="event-banner-fit-hint" className="max-w-sm text-xs text-muted">
                Unticked, it&rsquo;s cropped around your focus point.
              </p>
            </div>
            {/* The banner as it shows from 1024px (5:2) and on a phone (4:5): whole on the photo's blurred backdrop
                (at the top on a phone), or cropped as the banner crops it (FeaturedCarousel's focal defaults when
                there's no focus). Over each, the home's scrim (banner-scrim) where the words sit. */}
            {shown && (
              <div data-banner-previews="" className="flex w-full items-end gap-3 sm:w-auto">
                <BannerPreview
                  label="Banner"
                  data={{ "data-banner-preview": "" }}
                  className="min-w-0 flex-1 sm:w-64 sm:flex-none"
                  frameClassName="aspect-[5/2]"
                  scrimClassName="h-2/3"
                  imgClassName={bannerFit === "whole" || focus ? undefined : "object-[50%_35%]"}
                  poster={poster}
                  shown={shown}
                  focus={focus}
                  bannerFit={bannerFit}
                  title={title}
                />
                <BannerPreview
                  label="Phone"
                  data={{ "data-banner-phone-preview": "" }}
                  className="w-20 shrink-0"
                  frameClassName="aspect-[4/5]"
                  scrimClassName="h-3/4"
                  imgClassName={bannerFit === "whole" ? "object-top" : focus ? undefined : "object-[50%_50%]"}
                  poster={poster}
                  shown={shown}
                  focus={focus}
                  bannerFit={bannerFit}
                  title={title}
                />
              </div>
            )}
          </div>
        </div>
      )}
          </div>
        </details>
      )}
      {(pickError || error) && (
        // A refused pick (too small, not a photo) is said at once: nothing else changes on screen, and focus stays
        // on the picker. Keyed, so a new one is a new alert rather than a quiet change of an old error's words.
        <p
          key={pickError ? "pick" : "error"}
          id="event-image-error"
          role={pickError ? "alert" : undefined}
          className="text-sm text-danger error-icon"
        >
          {pickError ?? error}
        </p>
      )}
    </div>
  );
}

/**
 * One of the editor's previews of the home banner: the photo in the banner's frame, as the banner shows it (whole
 * or cropped), with the home's scrim (banner-scrim, its fade scaled to the preview) over the share of it the words
 * take there: about two thirds of the 5:2 banner, three quarters of a phone's 4:5 slide.
 */
function BannerPreview({
  label,
  data,
  className,
  frameClassName,
  scrimClassName,
  imgClassName,
  poster,
  shown,
  focus,
  bannerFit,
  title,
}: {
  label: string;
  data: Record<`data-${string}`, string>;
  className: string;
  frameClassName: string;
  scrimClassName: string;
  imgClassName: string | undefined;
  poster: EventPoster;
  shown: string;
  focus: ImageFocus | null;
  bannerFit: BannerFit;
  title: string;
}) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <div data-surface="ink" {...data} className="relative overflow-hidden rounded-control">
        <EventArt
          poster={poster}
          imageUrl={shown}
          imageFocus={focus}
          imgClassName={imgClassName}
          title={title.trim() || "Untitled event"}
          fit={bannerFit === "whole" ? "contain" : "poster"}
          className={`${frameClassName} w-full`}
        />
        <div aria-hidden="true" data-preview-scrim="" className={`banner-scrim banner-scrim-scaled absolute inset-x-0 bottom-0 ${scrimClassName}`} />
      </div>
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
}
