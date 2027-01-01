"use client";

import { useState } from "react";
import ChatSheet from "@/components/event-chat/ChatSheet";
import { CHAT_TEXT_BUTTON_CLASS } from "@/components/event-chat/shared";
import MessageField from "@/components/messages/MessageField";
import { Button } from "@/components/ui/Button";
import { EVENT_ALBUM_CAPTION_MAX_LENGTH } from "@/lib/event-album-rules";
import { photosText } from "./album-words";

/** A picked photo waiting for Add: the file, a local picture of it, and its caption so far. */
export interface PickedPhoto {
  key: string;
  file: File;
  preview: string | null;
  caption: string;
}

function ReviewThumb({ photo }: { photo: PickedPhoto }) {
  const [broken, setBroken] = useState(false);
  return photo.preview && !broken ? (
    // eslint-disable-next-line @next/next/no-img-element -- a local object URL of the picked file
    <img src={photo.preview} alt="" onError={() => setBroken(true)} className="size-18 shrink-0 rounded-control bg-surface object-cover" />
  ) : (
    <span aria-hidden="true" className="block size-18 shrink-0 rounded-control bg-surface" />
  );
}

/**
 * Review before adding (docs/design/event-chat.md §5.10 step 2): "Add 7 photos", a row per photo (its 72 thumb, an
 * optional caption, used as its alt text, and Remove), the line about who sees them, and the one `signal` button.
 * Captions are one line (the API refuses line breaks), so a line break typed or pasted becomes a space. Removing the
 * last photo closes it. `notice`: said when more were picked than can be added.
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
  const title = `Add ${photosText(photos.length)}`;
  return (
    <ChatSheet
      open={open}
      onClose={onClose}
      title={title}
      titleId="album-review-title"
      footer={
        <Button variant="signal" size="lg" className="w-full" onClick={onAdd}>
          {title}
        </Button>
      }
    >
      {notice && (
        <p role="status" className="body-s">
          {notice}
        </p>
      )}
      <ul aria-label="Photos to add" className="flex flex-col">
        {photos.map((photo, index) => (
          <li key={photo.key} className="flex items-start gap-3 border-surface-border py-3 not-first:border-t">
            <ReviewThumb photo={photo} />
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <MessageField
                id={`album-caption-${photo.key}`}
                label={
                  <>
                    Caption (optional)<span className="sr-only"> for photo {index + 1}</span>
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
                aria-label={`Remove photo ${index + 1}`}
                onClick={() => onRemove(photo.key)}
                className={`${CHAT_TEXT_BUTTON_CLASS} body-s self-start`}
              >
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
      <p className="body-s text-muted">People at this event can see and save these. Only add photos you took.</p>
    </ChatSheet>
  );
}
