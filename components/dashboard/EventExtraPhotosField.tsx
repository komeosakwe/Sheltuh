"use client";

import { useEffect, useRef, useState } from "react";
import PrivateEventImage from "@/components/admin/PrivateEventImage";
import { FORM_HINT, FORM_INPUT, FORM_LABEL, TEXT_LINK } from "@/components/dashboard/editor/form-styles";
import type { GetToken } from "@/lib/api/client";
import type { AdminEventRecord } from "@/lib/api/types";
import { EXTRA_PHOTO_DESCRIPTION_MAX_LENGTH, MAX_EVENT_EXTRA_PHOTOS, type EventExtraPhoto } from "@/lib/event-extra-photos";
import { ImageError, prepareEventImage } from "@/lib/image";

/** The file picker, where an `extraPhotos` error is focused. */
export const EXTRA_PHOTOS_INPUT_ID = "event-image-extra";

/** A chosen (already downsized) photo waiting to be saved with the event. */
interface PendingPhoto {
  key: string;
  image: Blob;
  description: string;
}

interface ExtraPhotoRoutes {
  add: (eventId: string, image: Blob, description: string) => Promise<AdminEventRecord>;
  remove: (eventId: string, photoId: string) => Promise<AdminEventRecord>;
}

export type ExtraPhotosState = ReturnType<typeof useExtraPhotos>;

/** The editor's unsaved changes to an event's extra photos, and `sync`, which saves them after the event itself. */
export function useExtraPhotos() {
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  /** Saved photos to remove, by id. */
  const [removed, setRemoved] = useState<string[]>([]);

  /**
   * Sends the changes one at a time, removals first (they make room), and
   * returns the latest record. Each is done with as soon as it's saved, so a
   * retry sends only the rest. `kept` gets the record as it is before the
   * first and after each (what to show, and its version is the next save's);
   * `stopped`, when one fails, the last of those.
   */
  async function sync(
    record: AdminEventRecord,
    routes: ExtraPhotoRoutes,
    kept: (record: AdminEventRecord) => void,
    stopped: (record: AdminEventRecord) => void,
  ) {
    let latest = record;
    kept(latest);
    try {
      for (const photoId of removed) {
        latest = await routes.remove(record.eventId, photoId);
        setRemoved((prev) => prev.filter((id) => id !== photoId));
        kept(latest);
      }
      for (const photo of pending) {
        latest = await routes.add(record.eventId, photo.image, photo.description);
        setPending((prev) => prev.filter((p) => p.key !== photo.key));
        kept(latest);
      }
    } catch (err) {
      stopped(latest);
      throw err;
    }
    return latest;
  }

  return { pending, setPending, removed, setRemoved, sync };
}

/**
 * The admin editor's "More photos", under the main photo: the event's extra
 * photos (lib/event-extra-photos.ts), and more to add, each with an optional
 * description. Like the main photo, nothing changes until the event is saved.
 */
export default function EventExtraPhotosField({
  getToken,
  saved,
  state,
  canAdd,
  locked,
  error,
  onChange,
}: {
  getToken: GetToken;
  /** The event's saved extra photos, in order. */
  saved: readonly EventExtraPhoto[];
  state: ExtraPhotosState;
  /** The event has (or is getting) a main photo. */
  canAdd: boolean;
  /** While the event is being saved: the photos being sent can't change. */
  locked: boolean;
  error?: string;
  /** Something changed: an earlier error no longer applies. */
  onChange: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const { pending, setPending, removed, setRemoved } = state;
  const shown = saved.filter((photo) => !removed.includes(photo.photoId));
  const count = shown.length + pending.length;
  const full = count >= MAX_EVENT_EXTRA_PHOTOS;
  const blocked = full || !canAdd;
  const message = pickError ?? error;

  if (!canAdd && count === 0) return null;

  async function handlePick(files: File[]) {
    if (files.length === 0 || blocked) return;
    setPickError(null);
    onChange();
    const room = MAX_EVENT_EXTRA_PHOTOS - count;
    const problems: string[] = [];
    if (files.length > room) problems.push(`Only ${room} more can be added, so the rest weren\u2019t.`);
    for (const file of files.slice(0, room)) {
      try {
        const image = await prepareEventImage(file);
        setPending((prev) => [...prev, { key: crypto.randomUUID(), image, description: "" }]);
      } catch (err) {
        problems.push(`${file.name}: ${err instanceof ImageError ? err.message : "Couldn\u2019t read that image."}`);
      }
    }
    if (problems.length > 0) setPickError(problems.join(" "));
  }

  /** The photo's row goes with its Remove button: focus moves to the picker rather than the page. */
  function afterRemove() {
    setPickError(null);
    onChange();
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  return (
    <div role="group" aria-labelledby="extra-photos-title" className="flex flex-col gap-4 border-t border-surface-border pt-4">
      <div className="flex flex-col gap-1">
        <p id="extra-photos-title" className={FORM_LABEL}>
          More photos
        </p>
        <p id="extra-photos-hint" className={FORM_HINT}>
          Up to {MAX_EVENT_EXTRA_PHOTOS}, shown on the event page under the description. Added when you save.
        </p>
      </div>
      {count > 0 && (
        <ul className="flex flex-col gap-4">
          {shown.map((photo, index) => (
            <li key={photo.photoId} className="flex items-start gap-4">
              <div className="aspect-square w-24 shrink-0 overflow-hidden rounded-control bg-surface">
                <PrivateEventImage imageUrl={photo.url} getToken={getToken} className="size-full object-cover" />
              </div>
              <div className="flex min-w-0 flex-1 flex-col items-start gap-3">
                <p className="text-sm leading-[1.3] break-words text-foreground">{photo.description ?? `Photo ${index + 1}`}</p>
                <button
                  type="button"
                  aria-disabled={locked || undefined}
                  aria-label={`Remove extra photo ${index + 1}`}
                  onClick={() => {
                    if (locked) return;
                    setRemoved((prev) => [...prev, photo.photoId]);
                    afterRemove();
                  }}
                  className={TEXT_LINK}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
          {pending.map((photo, index) => {
            const n = shown.length + index + 1;
            const id = `extra-photo-${photo.key}`;
            return (
              <li key={photo.key} className="flex items-start gap-4">
                <div className="aspect-square w-24 shrink-0 overflow-hidden rounded-control bg-surface">
                  <BlobImage image={photo.image} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col items-start gap-2">
                  <label htmlFor={id} className={FORM_LABEL}>
                    <span className="sr-only">Extra photo {n}:</span> What it shows (optional)
                  </label>
                  <input
                    id={id}
                    type="text"
                    value={photo.description}
                    maxLength={EXTRA_PHOTO_DESCRIPTION_MAX_LENGTH}
                    readOnly={locked}
                    onChange={(e) => {
                      const description = e.target.value;
                      onChange();
                      setPending((prev) => prev.map((p) => (p.key === photo.key ? { ...p, description } : p)));
                    }}
                    className={FORM_INPUT}
                  />
                  <button
                    type="button"
                    aria-disabled={locked || undefined}
                    aria-label={`Remove extra photo ${n}`}
                    onClick={() => {
                      if (locked) return;
                      setPending((prev) => prev.filter((p) => p.key !== photo.key));
                      afterRemove();
                    }}
                    className={TEXT_LINK}
                  >
                    Remove
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <div>
        {/* As the main photo's: the native picker, visually hidden but focusable, its label styled as the button. */}
        <input
          ref={inputRef}
          id={EXTRA_PHOTOS_INPUT_ID}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          // Not `disabled`: a refused photo's error is focused here, whatever the count. A photo chosen while the event
          // is being saved waits for the next save.
          aria-disabled={blocked || undefined}
          onClick={(e) => {
            if (blocked) e.preventDefault();
          }}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = "";
            void handlePick(files);
          }}
          aria-describedby={message ? "extra-photos-hint extra-photos-error" : "extra-photos-hint"}
          aria-invalid={message ? true : undefined}
          className="peer sr-only"
        />
        <label
          htmlFor={EXTRA_PHOTOS_INPUT_ID}
          aria-disabled={blocked || undefined}
          className="inline-flex h-12 cursor-pointer items-center justify-center rounded-control border-control border-foreground bg-background px-6 text-base leading-[1.3] font-medium tracking-[-0.0075em] text-foreground hover:bg-foreground hover:text-background peer-focus-visible:outline-2 peer-focus-visible:outline-offset-3 peer-focus-visible:outline-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-40"
        >
          Add another photo
        </label>
      </div>
      {full && <p className={FORM_HINT}>That&rsquo;s all {MAX_EVENT_EXTRA_PHOTOS}. Remove one to add another.</p>}
      {message && (
        <p id="extra-photos-error" role="alert" className="text-sm text-danger">
          {message}
        </p>
      )}
    </div>
  );
}

/** A chosen photo's preview (an object URL, revoked with it). */
function BlobImage({ image }: { image: Blob }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const url = URL.createObjectURL(image);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- derived object URL, revoked in cleanup
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);
  // eslint-disable-next-line @next/next/no-img-element -- local object URL
  return src ? <img src={src} alt="" className="size-full object-cover" /> : null;
}
