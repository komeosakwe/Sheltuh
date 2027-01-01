"use client";

import { useState, type Ref } from "react";
import InlineReauth from "@/components/auth/InlineReauth";
import { AlertIcon, CheckIcon } from "@/components/event-chat/ChatIcons";
import { CHAT_TEXT_BUTTON_CLASS } from "@/components/event-chat/shared";
import type { AccountRef } from "@/lib/auth/account";
import { albumFailureText } from "@/lib/event-album-failures";
import { ALBUM_UPLOAD_WORDS, type AlbumUploadItem, type AlbumUploadSnapshot } from "@/lib/event-album-upload-queue";
import { photosText } from "./album-words";

type UploadItem = AlbumUploadItem<File>;

/** "Photo 3" and, where known, its file name ("Photo 3, IMG_2041.jpg"). */
export function uploadName(item: Pick<UploadItem, "n" | "name">): string {
  return item.name ? `Photo ${item.n}, ${item.name}` : `Photo ${item.n}`;
}

function statusWords(item: UploadItem): string {
  switch (item.status) {
    case "waiting":
      return "waiting";
    case "preparing":
    case "uploading":
    case "adding":
      return "adding";
    case "done":
      return "added";
    case "failed":
      return `not added. ${item.failure ? albumFailureText(item.failure) : ""}`.trim();
  }
}

function Thumb({ item, size }: { item: UploadItem; size: "56" | "40" }) {
  const [broken, setBroken] = useState(false);
  const box = size === "56" ? "size-14" : "size-10";
  return item.preview && !broken ? (
    // eslint-disable-next-line @next/next/no-img-element -- a local object URL of the picked file
    <img src={item.preview} alt="" onError={() => setBroken(true)} className={`${box} shrink-0 rounded-control bg-surface object-cover`} />
  ) : (
    <span aria-hidden="true" className={`${box} block shrink-0 rounded-control bg-surface`} />
  );
}

/**
 * The upload tray above the grid (docs/design/event-chat.md §5.10): "Adding 7 photos" and "3 done", a 4px bar of
 * what's been sent across the batch (a progressbar read as "3 of 7"; its fill is a transform, so reduced motion only
 * loses the 150 ms ease), the picked photos' thumbs with a status glyph under each (nothing drawn on them), then
 * Cancel, Details (each failed photo's reason and its own Try again) and Try again. While photos are going it says to
 * keep the page open (the page also asks before it's closed). Progress is never announced step by step: the page says
 * when it starts and ends. A session that ran out is signed back in right here. Try again is only offered for failures
 * it can help (not `final`).
 */
export default function Uploads({
  snapshot,
  onCancel,
  onRetry,
  onRetryAll,
  onSignedIn,
  owner,
  regionRef,
}: {
  snapshot: AlbumUploadSnapshot<File>;
  onCancel: () => void;
  onRetry: (id: string) => void;
  onRetryAll: () => void;
  onSignedIn: () => void;
  owner?: AccountRef;
  regionRef?: Ref<HTMLElement>;
}) {
  const [details, setDetails] = useState(false);
  const { items, running, done, failed, fraction } = snapshot;
  const total = items.length;
  const retryable = items.some((i) => i.status === "failed" && !i.failure?.final);
  const title = running ? `Adding ${photosText(total)}` : failed === 0 ? `${photosText(done)} added` : `${done} of ${total} added`;

  return (
    <section ref={regionRef} tabIndex={-1} aria-labelledby="album-uploads-title" className="flex flex-col gap-3 rounded-card border border-surface-border bg-card p-4 outline-offset-2">
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="album-uploads-title" className="body-m flex items-center gap-2 font-semibold">
            {!running && failed === 0 && <CheckIcon className="size-5 shrink-0" />}
            {title}
          </h2>
          {running && <p className="font-mono text-sm leading-5 whitespace-nowrap text-muted">{done} done</p>}
        </div>
        <div
          role="progressbar"
          aria-labelledby="album-uploads-title"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          aria-valuetext={`${done} of ${total}`}
          className="h-1 overflow-hidden rounded-xs bg-surface"
        >
          <div
            className="h-full origin-left bg-foreground motion-safe:transition-transform motion-safe:duration-150"
            style={{ transform: `scaleX(${fraction})` }}
          />
        </div>
      </div>

      <ul aria-label="Photos being added" className="no-scrollbar flex gap-2 overflow-x-auto">
        {items.map((item) => (
          <li key={item.id} className="flex shrink-0 flex-col items-center gap-1">
            <Thumb item={item} size="56" />
            <span aria-hidden="true" className="flex size-4 items-center justify-center">
              {item.status === "done" && <CheckIcon className="size-4" />}
              {item.status === "failed" && <AlertIcon className="size-4 text-danger" />}
            </span>
            <span className="sr-only">
              {uploadName(item)}: {statusWords(item)}
            </span>
          </li>
        ))}
      </ul>

      {running && <p className="body-s text-muted">{ALBUM_UPLOAD_WORDS.keepOpen}</p>}

      {failed > 0 && !running && (
        <p className="body-s text-danger">
          {failed} couldn&rsquo;t be added.
        </p>
      )}

      {snapshot.sessionExpired && !running && (
        <div className="border-l-2 border-danger py-1 pl-4 text-sm">
          <p>Your session has expired. Sign in again to add your photos: they&rsquo;re still here.</p>
          <InlineReauth expectedAccount={owner} onSignedIn={onSignedIn} />
        </div>
      )}

      <div className="flex flex-wrap gap-x-4">
        {running && (
          <button type="button" onClick={onCancel} className={`${CHAT_TEXT_BUTTON_CLASS} body-s`}>
            Cancel
          </button>
        )}
        {failed > 0 && (
          <button type="button" aria-expanded={details} aria-controls="album-upload-details" onClick={() => setDetails((d) => !d)} className={`${CHAT_TEXT_BUTTON_CLASS} body-s`}>
            Details
          </button>
        )}
        {failed > 0 && !running && retryable && !snapshot.sessionExpired && (
          <button type="button" onClick={onRetryAll} className={`${CHAT_TEXT_BUTTON_CLASS} body-s`}>
            Try again
          </button>
        )}
      </div>

      {failed > 0 && details && (
        <ul id="album-upload-details" className="flex flex-col border-t border-surface-border">
          {items
            .filter((i) => i.status === "failed")
            .map((item) => (
              <li key={item.id} className="flex items-center gap-3 border-b border-surface-border py-2 last:border-b-0">
                <Thumb item={item} size="40" />
                <p className="body-s min-w-0 flex-1 break-words">
                  <span className="font-semibold">{uploadName(item)}:</span>{" "}
                  <span className="text-danger">{item.failure ? albumFailureText(item.failure) : null}</span>
                </p>
                {!item.failure?.final && !snapshot.sessionExpired && (
                  <button
                    type="button"
                    aria-label={`Try again, ${uploadName(item)}`}
                    onClick={() => onRetry(item.id)}
                    className={`${CHAT_TEXT_BUTTON_CLASS} body-s shrink-0`}
                  >
                    Try again
                  </button>
                )}
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
