"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import ChatMenu, { type ChatMenuItem } from "@/components/event-chat/ChatMenu";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, CloseIcon, DownloadIcon, HideIcon, MoreIcon } from "@/components/event-chat/ChatIcons";
import { HostMark } from "@/components/event-chat/ChatMessageList";
import { CHAT_TEXT_BUTTON_CLASS } from "@/components/event-chat/shared";
import type { EventPhoto } from "@/lib/api/types";
import { addedByLine, photoAlt } from "./album-words";

/** The viewer's bar buttons: 44, 40 from 1024 with a fine pointer; white on black. */
const BAR_BUTTON_CLASS =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-control text-foreground hover:bg-hover lg-fine:size-10";
/** The action row's cells (§5.11): 64 tall, an icon over a label. */
const ACTION_CLASS =
  "flex min-h-16 flex-1 flex-col items-center justify-center gap-1 rounded-control font-mono text-xs leading-4 hover:bg-hover aria-disabled:text-disabled aria-disabled:hover:bg-transparent";

export interface Announcements {
  status: { text: string; n: number };
  alert: { text: string; n: number };
}

/**
 * The photo viewer (docs/design/event-chat.md §5.11, web): a full-viewport modal `<dialog>` on black in both themes
 * (`data-surface="ink"`), in three bands: the bar (Close, "12 of 48", Photo options), the photo `contain` between them
 * (the thumbnail scaled first, the 2048 px JPEG over it once it's in, fading in over 150 ms), and the caption, who
 * added it and when, and Previous, Download, Next. ← and → page, Escape closes (the caller puts focus back on the
 * tile). The counter takes focus on open; paging leaves focus on the button and the new position is said in the
 * viewer's own live region (the page's are inert under the modal). At the ends Previous and Next stay focusable,
 * marked disabled, and say "First photo" / "Last photo". A photo removed while open says so in its place. A photo
 * whose image doesn't load asks for its links to be read again (`onLinkFailed`); the host's photos carry the host mark
 * (the two dots and "Host", as in the chat).
 */
export default function Lightbox({
  open,
  photo,
  position,
  total,
  hasPrevious,
  hasNext,
  onPrevious,
  onNext,
  onClose,
  menuFor,
  onDownload,
  onUnhide,
  hiddenNote,
  timeZone,
  announcements,
  counterRef: givenCounterRef,
  onLinkFailed,
}: {
  open: boolean;
  /** Null: the photo at this place was removed while it was open. */
  photo: EventPhoto | null;
  /** 0-based. */
  position: number;
  total: number;
  hasPrevious: boolean;
  hasNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onClose: () => void;
  /** Photo options for a photo (Report, Hide or Unhide, Delete). */
  menuFor: (photo: EventPhoto) => ChatMenuItem[];
  /** Gets the download's link and starts it; resolves to an error sentence, or null when it started. */
  onDownload: (photo: EventPhoto) => Promise<string | null>;
  /** The host's Unhide, on a hidden photo. */
  onUnhide?: (photo: EventPhoto) => void;
  /** Under "Hidden from members." for the host (who hid it, when known). */
  hiddenNote?: string;
  timeZone: string;
  announcements: Announcements;
  /** The "12 of 48" counter, so the caller can put focus on it (after a delete). */
  counterRef?: RefObject<HTMLParagraphElement | null>;
  /** The open photo's image didn't load. */
  onLinkFailed?: (photo: EventPhoto) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const ownCounterRef = useRef<HTMLParagraphElement>(null);
  const counterRef = givenCounterRef ?? ownCounterRef;
  const [fullLoaded, setFullLoaded] = useState<string | null>(null);
  const [download, setDownload] = useState<{ photoId: string; state: "busy" | "done" } | null>(null);
  const [captionOpen, setCaptionOpen] = useState<string | null>(null);
  const [clamped, setClamped] = useState(false);
  const captionRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      counterRef.current?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open, counterRef]);

  // Whether the caption is cut at 3 lines (a "More" then opens it in full).
  const photoId = photo?.photoId ?? null;
  useLayoutEffect(() => {
    const el = captionRef.current;
    setClamped(Boolean(el && el.scrollHeight > el.clientHeight + 1));
  }, [photoId, open]);

  // The "Downloaded" mark goes after 2 s.
  useEffect(() => {
    if (download?.state !== "done") return;
    const timer = setTimeout(() => setDownload(null), 2000);
    return () => clearTimeout(timer);
  }, [download]);

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    const target = event.target as HTMLElement;
    if (target.closest("[role='menu'], input, textarea")) return;
    if (event.key === "ArrowLeft" && hasPrevious) {
      event.preventDefault();
      onPrevious();
    } else if (event.key === "ArrowRight" && hasNext) {
      event.preventDefault();
      onNext();
    }
  }

  async function startDownload(current: EventPhoto) {
    if (download?.state === "busy") return;
    setDownload({ photoId: current.photoId, state: "busy" });
    const error = await onDownload(current);
    setDownload(error ? null : { photoId: current.photoId, state: "done" });
  }

  const downloadState = photo && download?.photoId === photo.photoId ? download.state : null;
  const counter = `${position + 1} of ${Math.max(total, position + 1)}`;

  const menuItems = photo ? menuFor(photo) : [];
  let content: ReactNode = null;
  if (open) {
    content = (
      <div className="flex h-full flex-col">
        <div className="flex h-14 shrink-0 items-center justify-between gap-2 px-2">
          <button type="button" aria-label="Close" onClick={onClose} className={BAR_BUTTON_CLASS}>
            <CloseIcon className="size-6" />
          </button>
          <p ref={counterRef} tabIndex={-1} className="font-mono text-sm leading-5 tabular-nums outline-offset-2">
            {counter}
          </p>
          {photo && menuItems.length > 0 ? (
            <ChatMenu
              label="Photo options"
              items={menuItems}
              buttonClassName={BAR_BUTTON_CLASS}
              buttonLabel="Photo options"
              buttonData="photo-options"
              buttonContent={<MoreIcon className="size-6" />}
              title={{ heading: "Photo options" }}
            />
          ) : (
            <span className="size-11 lg-fine:size-10" />
          )}
        </div>

        <div className="relative min-h-0 flex-1">
          {photo ? (
            <>
              {/* eslint-disable-next-line @next/next/no-img-element -- signed R2 links; the thumbnail shows scaled until the full photo is in */}
              <img src={photo.thumbUrl} alt="" aria-hidden="true" className="absolute inset-0 size-full object-contain" />
              {/* eslint-disable-next-line @next/next/no-img-element -- signed R2 links (2048 px JPEG) */}
              <img
                key={`${photo.photoId}#${photo.fullUrl}`}
                src={photo.fullUrl}
                alt={photoAlt(photo)}
                width={photo.width}
                height={photo.height}
                onLoad={() => setFullLoaded(photo.photoId)}
                onError={() => onLinkFailed?.(photo)}
                className={`absolute inset-0 size-full object-contain motion-safe:transition-opacity motion-safe:duration-150 ${
                  fullLoaded === photo.photoId ? "opacity-100" : "opacity-0"
                }`}
              />
            </>
          ) : (
            <p className="body-s absolute inset-0 flex items-center justify-center px-6 text-center text-muted">
              This photo isn&rsquo;t available any more.
            </p>
          )}
        </div>

        <div className="shrink-0 px-4 pt-4 pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:px-6">
          <div className="mx-auto flex w-full max-w-2xl flex-col">
            {photo?.hidden && (
              <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="body-s flex items-center gap-2">
                  <HideIcon className="size-4 shrink-0" />
                  Hidden from members.
                  {hiddenNote && <span className="text-muted">{hiddenNote}</span>}
                </p>
                {onUnhide && (
                  <button type="button" onClick={() => onUnhide(photo)} className={`${CHAT_TEXT_BUTTON_CLASS} body-s`}>
                    Unhide
                  </button>
                )}
              </div>
            )}
            {photo?.caption && (
              <div className="flex flex-col items-start">
                <p
                  ref={captionRef}
                  className={`body-s break-words whitespace-pre-line ${captionOpen === photo.photoId ? "" : "line-clamp-3"}`}
                >
                  {photo.caption}
                </p>
                {clamped && captionOpen !== photo.photoId && (
                  <button type="button" onClick={() => setCaptionOpen(photo.photoId)} className={`${CHAT_TEXT_BUTTON_CLASS} body-s`}>
                    More
                  </button>
                )}
              </div>
            )}
            {photo && (
              <p className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-xs leading-4 text-muted">
                {photo.uploader.isHost && <HostMark />}
                <span>
                  {photo.uploader.isHost && <span className="sr-only">From the host. </span>}
                  {addedByLine(photo, new Date(), timeZone)}
                </span>
              </p>
            )}
            <div className="mt-3 flex gap-1">
              <button
                type="button"
                aria-disabled={!hasPrevious || undefined}
                onClick={() => hasPrevious && onPrevious()}
                className={ACTION_CLASS}
              >
                <ChevronLeftIcon className="size-6" />
                {hasPrevious ? "Previous" : "First photo"}
              </button>
              {photo && (
                <button
                  type="button"
                  aria-disabled={downloadState === "busy" || undefined}
                  onClick={() => void startDownload(photo)}
                  className={ACTION_CLASS}
                >
                  {downloadState === "done" ? <CheckIcon className="size-6" /> : <DownloadIcon className="size-6" />}
                  {downloadState === "busy" ? "Downloading…" : downloadState === "done" ? "Downloaded" : "Download"}
                </button>
              )}
              <button type="button" aria-disabled={!hasNext || undefined} onClick={() => hasNext && onNext()} className={ACTION_CLASS}>
                <ChevronRightIcon className="size-6" />
                {hasNext ? "Next" : "Last photo"}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <dialog
      ref={ref}
      aria-label="Photo viewer"
      data-surface="ink"
      onClose={(event) => {
        // A menu's own sheet inside it (below 640) closing isn't the viewer closing: React passes its close event up.
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={onKeyDown}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-background p-0 text-foreground backdrop:bg-ink"
    >
      {content}
      <p role="status" className="sr-only">
        <span key={announcements.status.n}>{announcements.status.text}</span>
      </p>
      <p role="alert" className="sr-only">
        <span key={announcements.alert.n}>{announcements.alert.text}</span>
      </p>
    </dialog>
  );
}

