"use client";

import { useState, type Ref } from "react";
import { AlertIcon, HideIcon } from "@/components/event-chat/ChatIcons";
import type { EventPhoto } from "@/lib/api/types";
import { photoAlt, tileLabel } from "./album-words";
import { ALBUM_GRID, TILE_CLASS } from "./options";

/** The grid's columns and gaps (docs/design/event-chat.md §3.2): 3 / 4 / 5 / 6, gap 4 then 8. */
const GRID_CLASS = "grid grid-cols-3 gap-1 md:grid-cols-4 md:gap-2 lg:grid-cols-5 xl:grid-cols-6";

function Tile({
  photo,
  index,
  total,
  onOpen,
  onLinkFailed,
}: {
  photo: EventPhoto;
  index: number;
  total: number;
  onOpen: (photo: EventPhoto, tile: HTMLButtonElement) => void;
  onLinkFailed?: (photo: EventPhoto, fromUser: boolean) => void;
}) {
  // By link: a fresh link (read again after a failure) starts loading afresh.
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const url = photo.thumbUrl;
  const state = failed === url ? "failed" : loaded === url ? "shown" : "loading";
  const radius = ALBUM_GRID === "inset" ? "rounded-control" : "";
  return (
    <button
      type="button"
      data-photo-id={photo.photoId}
      aria-label={tileLabel(photo, index, total)}
      onClick={(event) => {
        if (state === "failed") {
          // A tap on a tile that didn't load tries it again, with its link read again.
          setFailed(null);
          setAttempt((n) => n + 1);
          onLinkFailed?.(photo, true);
          return;
        }
        onOpen(photo, event.currentTarget);
      }}
      className={`${TILE_CLASS} ${radius}`.trim()}
    >
      {photo.hidden ? (
        <span className="flex size-full flex-col items-center justify-center gap-1 text-muted">
          <HideIcon className="size-6" />
          <span className="font-mono text-xs leading-4">Hidden</span>
        </span>
      ) : (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- signed R2 links, sized by the server (480 px WebP); next/image would proxy them */}
          <img
            key={`${url}#${attempt}`}
            src={url}
            alt={photoAlt(photo)}
            width={photo.width}
            height={photo.height}
            loading={index < 18 ? "eager" : "lazy"}
            decoding="async"
            onLoad={() => setLoaded(url)}
            onError={() => {
              setFailed(url);
              onLinkFailed?.(photo, false);
            }}
            className={`size-full object-cover motion-safe:transition-opacity motion-safe:duration-150 ${state === "shown" ? "opacity-100" : "opacity-0"} motion-safe:group-active/tile:opacity-85`}
          />
          {state === "failed" && (
            <span className="absolute inset-0 flex items-center justify-center text-muted">
              <AlertIcon className="size-5" />
              <span className="sr-only">Couldn&rsquo;t load. Select to try again.</span>
            </span>
          )}
        </>
      )}
    </button>
  );
}

/**
 * The contact sheet (docs/design/event-chat.md §4.2, §5.9): a `ul` of square tiles, each a button holding its `img`
 * (alt: the caption, else who took it), `cover`, on `surface` while it loads, fading in over 150 ms (instant with
 * reduced motion). Tiles touch (radius 0) and bleed to the screen's edges below 768. A hidden photo (the host's view)
 * shows no picture: the hide glyph and "Hidden". A tile that didn't load shows the alert glyph and asks for its link
 * to be read again (`onLinkFailed`: links expire); selecting it retries, reading the link again too.
 */
export default function AlbumGrid({
  photos,
  total,
  onOpen,
  onLinkFailed,
  listRef,
  label,
}: {
  photos: readonly EventPhoto[];
  /** The album's count, for "Photo 3 of 48". */
  total: number;
  onOpen: (photo: EventPhoto, tile: HTMLButtonElement) => void;
  /** A tile's image didn't load (`fromUser`: they selected it to try again). */
  onLinkFailed?: (photo: EventPhoto, fromUser: boolean) => void;
  listRef?: Ref<HTMLUListElement>;
  label: string;
}) {
  const bleed = ALBUM_GRID === "bleed" ? "-mx-4 md:mx-0" : "";
  return (
    <ul ref={listRef} aria-label={label} className={`${GRID_CLASS} ${bleed}`.trim()}>
      {photos.map((photo, index) => (
        <li key={photo.photoId}>
          <Tile photo={photo} index={index} total={total} onOpen={onOpen} onLinkFailed={onLinkFailed} />
        </li>
      ))}
    </ul>
  );
}
