"use client";

import { useEffect, useRef, useState } from "react";
import ChatSheet from "@/components/event-chat/ChatSheet";
import { CHAT_TEXT_BUTTON_CLASS } from "@/components/event-chat/shared";
import MessageField from "@/components/messages/MessageField";
import { Button } from "@/components/ui/Button";
import { EVENT_ALBUM_CAPTION_MAX_LENGTH } from "@/lib/event-album-rules";
import { photosText } from "./album-words";

/** A picked photo waiting for Add: the file, a small local picture of it (made after picking), and its caption so far. */
export interface PickedPhoto {
  key: string;
  file: File;
  preview: string | null;
  caption: string;
}

const titleId = "album-review-title";

function ReviewThumb({ photo }: { photo: PickedPhoto }) {
  const [broken, setBroken] = useState<string | null>(null);
  return photo.preview && broken !== photo.preview ? (
    // eslint-disable-next-line @next/next/no-img-element -- a local object URL of a small copy of the picked file
    <img src={photo.preview} alt="" onError={() => setBroken(photo.preview)} className="size-18 shrink-0 rounded-control bg-surface object-cover" />
  ) : (
    <span aria-hidden="true" className="block size-18 shrink-0 rounded-control bg-surface" />
  );
}

/** "photo 2, IMG_2041.jpg": the row's name for screen readers. */
function rowName(photo: PickedPhoto, index: number): string {
  return photo.file.name ? `photo ${index + 1}, ${photo.file.name}` : `photo ${index + 1}`;
}

/**
 * Review before adding (docs/design/event-chat.md §5.10 step 2): "Add 7 photos", a row per photo (its 72 thumb, an
 * optional caption, used as its alt text, and Remove, both named with the photo's number and file name), the line
 * about who sees them, and the one `signal` button. Captions are one line (the API refuses line breaks), so a line
 * break typed or pasted becomes a space. Removing a photo moves focus to the next row's caption, else the previous
 * row's Remove, else the title (removing the last photo closes it; the caller puts focus back). Closing it (Escape,
 * Close) with captions typed asks first: "Discard your captions?". `notice`: said when more were picked than can be
 * added.
 */
export default function ReviewDialog({
  photos,
  notice,
  onCaption,
  onRemove,
  onAdd,
  onClose,
}: {
  photos: readonly PickedPhoto[];
  notice: string | null;
  onCaption: (key: string, caption: string) => void;
  onRemove: (key: string) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  const open = photos.length > 0;
  // The discard question, for this set of photos (a new pick starts at the list again).
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const confirming = open && confirmFor === photos[0]?.key;
  const listRef = useRef<HTMLUListElement>(null);
  const focusAfterRemove = useRef<{ kind: "caption" | "remove" | "title"; key?: string } | null>(null);
  const title = confirming ? "Discard your captions?" : `Add ${photosText(photos.length)}`;
  const typed = photos.some((p) => p.caption.trim() !== "");

  // Focus after a Remove, once the row has gone.
  useEffect(() => {
    const target = focusAfterRemove.current;
    if (!target || photos.length === 0) return;
    focusAfterRemove.current = null;
    const element =
      target.kind === "caption" && target.key
        ? document.getElementById(`album-caption-${target.key}`)
        : target.kind === "remove" && target.key
          ? listRef.current?.querySelector<HTMLElement>(`[data-remove="${CSS.escape(target.key)}"]`)
          : null;
    (element ?? document.getElementById(titleId))?.focus();
  }, [photos]);

  function remove(index: number) {
    const next = photos[index + 1];
    const previous = photos[index - 1];
    focusAfterRemove.current = next ? { kind: "caption", key: next.key } : previous ? { kind: "remove", key: previous.key } : { kind: "title" };
    onRemove(photos[index].key);
  }

  function dismiss() {
    if (typed && !confirming) setConfirmFor(photos[0]?.key ?? null);
    else onClose();
  }

  return (
    <ChatSheet
      open={open}
      onClose={onClose}
      onDismiss={dismiss}
      title={title}
      titleId={titleId}
      step={confirming ? "confirm" : "review"}
      footer={
        confirming ? null : (
          <Button variant="signal" size="lg" className="w-full" onClick={onAdd}>
            {title}
          </Button>
        )
      }
    >
      {confirming ? (
        <div className="flex flex-col gap-4">
          <p className="body-s">The photos aren&rsquo;t added, and the captions you typed are lost.</p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Button variant="danger" size="lg" className="w-full sm:w-auto" onClick={onClose}>
              Discard
            </Button>
            <Button variant="outline" size="lg" className="w-full sm:w-auto" onClick={() => setConfirmFor(null)}>
              Keep editing
            </Button>
          </div>
        </div>
      ) : (
        <>
          {notice && (
            <p role="status" className="body-s">
              {notice}
            </p>
          )}
          <ul ref={listRef} aria-label="Photos to add" className="flex flex-col">
            {photos.map((photo, index) => (
              <li key={photo.key} className="flex items-start gap-3 border-surface-border py-3 not-first:border-t">
                <ReviewThumb photo={photo} />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <MessageField
                    id={`album-caption-${photo.key}`}
                    label={
                      <>
                        Caption (optional)<span className="sr-only"> for {rowName(photo, index)}</span>
                      </>
                    }
                    hint="Helps people using screen readers."
                    value={photo.caption}
                    onChange={(value) => onCaption(photo.key, value.replace(/\s*[\r\n]+\s*/g, " "))}
                    rows={2}
                    max={EVENT_ALBUM_CAPTION_MAX_LENGTH}
                  />
                  <button
                    type="button"
                    data-remove={photo.key}
                    aria-label={`Remove ${rowName(photo, index)}`}
                    onClick={() => remove(index)}
                    className={`${CHAT_TEXT_BUTTON_CLASS} body-s self-start`}
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <p className="body-s text-muted">People at this event can see and save these. Only add photos you took.</p>
        </>
      )}
    </ChatSheet>
  );
}
