"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import EventArt from "@/components/EventArt";
import { TILE_CLASS } from "@/components/event-album/options";
import { assignPoster } from "@/lib/live/assign-poster";
import { photoAlt, photosText } from "@/components/event-album/album-words";
import type { EventPhoto } from "@/lib/api/types";
import { eventWhen, type ChatEventInfo } from "@/lib/event-chat-view";
import { ChevronRightIcon, HideIcon } from "./ChatIcons";

/** The rail's photos (§5.3 items 3 to 5): the album's page, its count, the newest six (null until read). */
export const RAIL_PHOTOS = 6;

export interface RailPhotos {
  href: string;
  count: number | null;
  items: readonly EventPhoto[] | null;
  /** The album opened on one photo. */
  tileHref: (photoId: string) => string;
}

const rowClass =
  "body-m flex min-h-11 w-full items-center justify-between gap-3 border-t border-surface-border text-start underline underline-offset-4 hover:decoration-2 lg-fine:min-h-10";

/**
 * "About this event" beside the messages (docs/design/event-chat.md §5.3): the event's image (16:9, radius 16), its
 * title, date and place, then (with an album) "Photos", its count and a 3 × 2 strip of the newest, each opening the
 * album's viewer on it, then link rows: "See all photos", the rules, Leave. Shown where
 * the chat's panel is at least 672 wide (a container query on the panel): the spec's frame is from 1280 without the
 * account sidebar, which takes 290 of the page here, so at 1440 it shows with the sidebar folded away. Absent
 * otherwise. `onShown` hears whether it's on screen (a container query, so a media query can't tell: a ResizeObserver
 * on the rail itself; without one, it counts as shown), so the strip is read only when it can be seen. A photo hidden
 * from members (the host's view) shows the hide glyph, as in the album.
 */
export default function EventRail({
  event,
  onRules,
  onLeave,
  photos,
  onShown,
}: {
  event: ChatEventInfo | null;
  /** `opener`: the row, for focus to come back to when the sheet closes. */
  onRules: (opener: HTMLElement) => void;
  /** Absent when they can't leave (not in it). */
  onLeave?: (opener: HTMLElement) => void;
  /** Absent without an album they can see. */
  photos?: RailPhotos;
  /** Whether the rail is on screen (it changes with the panel's width). */
  onShown?: (shown: boolean) => void;
}) {
  const ref = useRef<HTMLElement>(null);
  const onShownRef = useRef(onShown);
  useEffect(() => {
    onShownRef.current = onShown;
  });
  useEffect(() => {
    const rail = ref.current;
    if (!rail) return;
    if (typeof ResizeObserver === "undefined") {
      onShownRef.current?.(true);
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const box = entries.at(-1)?.contentRect;
      onShownRef.current?.(Boolean(box && box.width > 0));
    });
    observer.observe(rail);
    return () => observer.disconnect();
  }, []);
  return (
    <aside
      ref={ref}
      aria-label="About this event"
      className="hidden w-80 shrink-0 flex-col overflow-y-auto border-l border-surface-border p-6 @2xl:flex"
    >
      {event && (
        <>
          <Link href={`/events/${event.slug}`} tabIndex={-1} aria-hidden="true" className="block">
            <EventArt
              poster={assignPoster(event.slug)}
              title={event.title}
              imageUrl={event.imageUrl}
              imageFocus={event.imageFocus}
              sizes="272px"
              className="aspect-video w-full overflow-hidden rounded-card"
            />
          </Link>
          <h2 className="heading-h4 mt-4 break-words">{event.title}</h2>
          <p className="mt-1 font-mono text-sm leading-5 text-muted">
            {eventWhen(event)}
            {(event.venueName || event.suburb) && (
              <>
                <br />
                {[event.venueName, event.suburb].filter(Boolean).join(", ")}
              </>
            )}
          </p>
        </>
      )}
      {photos && (
        <section aria-labelledby="rail-photos-title" className={`${event ? "mt-6" : ""} flex flex-col gap-3`}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="rail-photos-title" className="heading-h4">
              Photos
            </h2>
            {photos.count !== null && <p className="font-mono text-sm leading-5 text-muted">{photosText(photos.count)}</p>}
          </div>
          {photos.count === 0 ? (
            <p className="body-s text-muted">No photos yet.</p>
          ) : (
            photos.items &&
            photos.items.length > 0 && (
              <ul className="grid grid-cols-3 gap-1">
                {photos.items.slice(0, RAIL_PHOTOS).map((photo) => (
                  <li key={photo.photoId}>
                    {photo.hidden ? (
                      <Link
                        href={photos.tileHref(photo.photoId)}
                        aria-label={`${photoAlt(photo)}, hidden from members`}
                        className={`${TILE_CLASS} flex flex-col items-center justify-center gap-1 text-muted`}
                      >
                        <HideIcon className="size-5" />
                        <span aria-hidden="true" className="font-mono text-xs leading-4">
                          Hidden
                        </span>
                      </Link>
                    ) : (
                      <Link href={photos.tileHref(photo.photoId)} className={`${TILE_CLASS} block`}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- signed R2 links (480 px WebP) */}
                        <img src={photo.thumbUrl} alt={photoAlt(photo)} width={photo.width} height={photo.height} className="size-full object-cover" />
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
            )
          )}
        </section>
      )}
      <div className={`${photos ? "mt-4" : event ? "mt-6" : ""} flex flex-col`}>
        {photos && (
          <Link href={photos.href} className={rowClass}>
            See all photos
            <ChevronRightIcon className="size-4 shrink-0" />
          </Link>
        )}
        <button type="button" onClick={(event) => onRules(event.currentTarget)} className={rowClass}>
          Community rules
          <ChevronRightIcon className="size-4 shrink-0" />
        </button>
        {onLeave && (
          <button type="button" onClick={(event) => onLeave(event.currentTarget)} className={rowClass}>
            Leave chat
          </button>
        )}
      </div>
    </aside>
  );
}
