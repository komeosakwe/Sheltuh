"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactNode } from "react";
import InlineReauth from "@/components/auth/InlineReauth";
import ChatMenu, { type ChatMenuItem } from "@/components/event-chat/ChatMenu";
import { EyeIcon, FlagIcon, HideIcon, MoreIcon, PlusIcon, TrashIcon } from "@/components/event-chat/ChatIcons";
import { SESSION_ENDED, type StepResult } from "@/components/event-chat/ChatSteps";
import { goneFor, goneWords } from "@/components/event-chat/chat-outcomes";
import { browserOffline } from "@/components/event-chat/feed-errors";
import { CHAT_TEXT_BUTTON_CLASS, eventChatHref } from "@/components/event-chat/shared";
import { THREAD_ACTION_CLASS } from "@/components/messages/shared";
import BackLink from "@/components/ui/BackLink";
import { Button, buttonClass, ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import type { GetToken } from "@/lib/api/client";
import {
  addAlbumPhoto,
  createAlbumUpload,
  deleteAlbumPhoto,
  getAlbumPhotoDownload,
  getEventAlbum,
  hideAlbumPhoto,
  putAlbumUploadWithProgress,
  reportAlbumPhoto,
  setEventAlbumSettings,
  unhideAlbumPhoto,
} from "@/lib/api/event-album";
import { getEventChat } from "@/lib/api/event-chat";
import { blockMember } from "@/lib/api/messages";
import { getPublicEventBySlug } from "@/lib/api/public-events";
import type { EventChatState, EventAlbumSummary, EventPhoto, PhotoReportReason } from "@/lib/api/types";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { ALBUM_FEED_WORDS, ALBUM_POLL_MS, AlbumFeed, EMPTY_ALBUM_FEED_SNAPSHOT, type AlbumFeedSnapshot } from "@/lib/event-album-feed";
import { albumFailureText, albumGoneWords, albumLoadOutcome } from "@/lib/event-album-failures";
import { EVENT_ALBUM_UPLOAD_TYPES, eventAlbumReportHidesAtOnce } from "@/lib/event-album-rules";
import { ALBUM_UPLOAD_WORDS, AlbumUploadQueue, EMPTY_ALBUM_UPLOADS, type AlbumUploadSnapshot } from "@/lib/event-album-upload-queue";
import { formatEventDateShort } from "@/lib/format";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import { albumErrorText, albumFailure } from "./album-errors";
import AlbumGrid from "./AlbumGrid";
import { albumNotice, albumShown, canAdd, emptyLine, noRoomText, overLimitText, photosText, pickLimit } from "./album-words";
import Lightbox from "./Lightbox";
import PhotoSteps, { type PhotoStep, type PhotoStepHandlers } from "./PhotoSteps";
import ReviewDialog, { type PickedPhoto } from "./ReviewDialog";
import { photoPreview, preparePhoto } from "./shrink-photo";
import Uploads from "./Uploads";

export { ALBUM_POLL_MS };

/** "12 photos added" stays this long, then the tray folds away. */
const DONE_SHOWN_MS = 4000;
/** What the file picker offers: the album's types, plus HEIC (refused with its own reason where it can't be opened). */
const PICKER_ACCEPT = [...EVENT_ALBUM_UPLOAD_TYPES, "image/heic", "image/heif"].join(",");

interface AlbumEvent {
  slug: string;
  title: string;
  startsAt: string;
  timeZone: string;
}

type View =
  | { status: "loading" }
  | { status: "session" }
  | { status: "error"; message: string }
  | { status: "gone"; title: string; line: string; state?: EventChatState }
  | { status: "outside"; state: EventChatState; summary: EventAlbumSummary }
  | { status: "ready"; state: EventChatState };

/** Where focus goes once the next render has committed. */
type Focus = "heading" | "tray" | "add" | "counter" | "photo-options" | { photoId: string } | { element: HTMLElement };

/** What the feed tells the page, set afresh each render (so it sees the current state). */
interface FeedEvents {
  onGone: () => void;
}

const noFeed = () => () => undefined;
const noSnapshot = (): AlbumFeedSnapshot => EMPTY_ALBUM_FEED_SNAPSHOT;
const noUploads = (): AlbumUploadSnapshot<File> => EMPTY_ALBUM_UPLOADS;

/**
 * An event's photos (docs/design/event-chat.md §5.9 to §5.14; the API is lib/api/event-album.ts, "Event album" in
 * docs/architecture.md). Reads the chat's state (who they are in it, the album's summary) and the event (its title and
 * time zone), then the album through the shared feed (lib/event-album-feed.ts: the newest 60, then every minute while
 * the page is visible the ones added since and the ones removed, links kept fresh; a host keeps hidden photos,
 * marked). Older pages load from a button (and by themselves as it scrolls into view); a failure says so with Try
 * again. Someone not in the chat is sent to join it; an album that's off, deleted or not there says so.
 *
 * Adding photos: the picker (at most 10, and what's left of the member's 30 and the album's 1,000), a review with
 * optional captions, then the tray (the shared AlbumUploadQueue: shrunk in the browser, two at a time, per-photo
 * retry from where it got to; the page asks before it's closed while photos are going). The viewer (Lightbox) pages
 * through what's loaded (loading more at the end), with Download, and Photo options: Report (then Block who added it),
 * the host's Hide and Unhide, Delete for your own. The host's "Photos on" is in Album options (and the chat's
 * settings). Failures are read by the shared classifier (album-errors.ts). Announcements go to the page's one polite
 * and one alert region, or the viewer's own while it's open (the page is inert under it); the connection line is a
 * polite status of its own.
 */
export default function EventAlbum({
  eventId,
  slug,
  getToken,
  initialPhotoId,
}: {
  eventId: string;
  slug?: string;
  getToken: GetToken;
  /** `?photo=`: open the viewer on it once it's loaded. */
  initialPhotoId?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ attempt: number; view: View } | null>(null);
  const view: View = result?.attempt === attempt ? result.view : { status: "loading" };
  const [event, setEvent] = useState<AlbumEvent | null>(null);
  const timeZone = event?.timeZone ?? PLATFORM_TIME_ZONE;
  const { owner } = useAccountOwner();

  const [feed, setFeed] = useState<AlbumFeed | null>(null);
  const snap = useSyncExternalStore(feed?.subscribe ?? noFeed, feed?.getSnapshot ?? noSnapshot, noSnapshot);

  const [viewer, setViewer] = useState<{ photoId: string; index: number } | null>(null);
  const [step, setStep] = useState<PhotoStep | null>(null);
  const [picked, setPicked] = useState<PickedPhoto[]>([]);
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const [noRoom, setNoRoom] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState({ text: "", n: 0 });
  const [alert, setAlertState] = useState({ text: "", n: 0 });
  const announce = useCallback((text: string) => setAnnouncement((c) => ({ text, n: c.n + 1 })), []);
  const sayAlert = useCallback((text: string) => setAlertState((c) => ({ text, n: c.n + 1 })), []);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const trayRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLUListElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const counterRef = useRef<HTMLParagraphElement>(null);
  const pendingFocus = useRef<Focus | null>(null);
  /** The tile the viewer was opened from, for focus to go back to. */
  const viewerOrigin = useRef<string | null>(null);
  /** Where focus goes when the sheet closes. */
  const stepOpener = useRef<HTMLElement | null>(null);
  /** A photo reported in a way that hides it (for a member): it leaves once the done step closes. */
  const leavesOnClose = useRef<string | null>(null);
  const reviewAdded = useRef(false);
  const openedInitial = useRef(false);
  const feedRef = useRef<AlbumFeed | null>(null);
  const events = useRef<FeedEvents | null>(null);
  /** The review's little pictures this page still owns (revoked when it goes; the tray's are the queue's). */
  const previewUrls = useRef(new Set<string>());
  const pickedRef = useRef<PickedPhoto[]>([]);

  useLayoutEffect(() => {
    feedRef.current = feed;
    pickedRef.current = picked;
  });

  useEffect(() => () => feed?.dispose(), [feed]);

  useEffect(() => {
    const urls = previewUrls.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  useEffect(() => {
    events.current = { onGone: () => setAttempt((n) => n + 1) };
  });

  // The uploads, kept across renders; stopped when the page goes.
  const [queue] = useState(
    () =>
      new AlbumUploadQueue<File, Blob>({
        prepare: preparePhoto,
        createUpload: (input) => createAlbumUpload(eventId, input, getToken),
        put: (upload, photo, options) => putAlbumUploadWithProgress(upload, photo.body, options),
        claim: (input) => addAlbumPhoto(eventId, input, getToken),
        classify: (err) => albumFailure(err, "upload"),
        release: (url) => URL.revokeObjectURL(url),
        newId: () => crypto.randomUUID(),
      }),
  );
  const uploads = useSyncExternalStore(queue.subscribe, queue.getSnapshot, noUploads);
  useEffect(() => {
    queue.reopen();
    return () => queue.dispose();
  }, [queue]);

  // What the uploads tell the page, set afresh each render (so it sees the current state).
  useEffect(() => {
    queue.listen({
      onAdded: (photo) => feedRef.current?.added(photo),
      onFinished({ added, failed }) {
        if (failed > 0) sayAlert(`${failed} couldn’t be added.`);
        else if (added > 0) announce(`${photosText(added)} added.`);
      },
    });
  });

  // "12 photos added" folds away after 4 s (focus in it goes to Add photos); failures stay until they're dealt with.
  useEffect(() => {
    if (uploads.running || uploads.items.length === 0 || uploads.failed > 0) return;
    const timer = setTimeout(() => {
      if (trayRef.current?.contains(document.activeElement)) pendingFocus.current = "add";
      queue.clear();
    }, DONE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [uploads, queue]);

  // Closing the page while photos are going asks first (they'd stop).
  useEffect(() => {
    if (!uploads.running) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      // Older browsers need a value set to ask.
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [uploads.running]);

  useEffect(() => {
    if (event) document.title = `${event.title} photos — Messages — Sheltüh`;
  }, [event]);

  /** A member's feed, its first page loaded. */
  const openFeed = useCallback(
    async (state: EventChatState, summary: EventAlbumSummary): Promise<AlbumFeed> => {
      const next = new AlbumFeed({
        api: { getPage: (page) => getEventAlbum(eventId, getToken, page) },
        classify: (err) => albumFailure(err, "read"),
        isOnline: () => !browserOffline(),
        isHost: state.me.isHost,
        summary,
        onGone: () => events.current?.onGone(),
      });
      try {
        await next.load();
      } catch (err) {
        next.dispose();
        throw err;
      }
      return next;
    },
    [eventId, getToken],
  );

  // First load (and Try again).
  useEffect(() => {
    let cancelled = false;
    const eventRead = slug
      ? getPublicEventBySlug(slug).then(
          (e): AlbumEvent | null =>
            e.eventId === eventId ? { slug: e.slug, title: e.title, startsAt: e.startsAt, timeZone: e.timeZone ?? PLATFORM_TIME_ZONE } : null,
          // The album works without it: the meta line just doesn't name the event.
          () => null,
        )
      : Promise.resolve(null);

    async function load(): Promise<{ view: View; feed?: AlbumFeed }> {
      const state = await getEventChat(eventId, getToken);
      const zone = (await eventRead)?.timeZone ?? PLATFORM_TIME_ZONE;
      if (!albumShown(state.album)) return { view: { status: "gone", ...albumGoneWords("paused"), state } };
      const gone = goneFor(state);
      if (gone) {
        const words = gone === "unavailable" ? albumGoneWords("unavailable") : goneWords(gone, state, zone);
        return { view: { status: "gone", ...words, state } };
      }
      if (!state.me.member) return { view: { status: "outside", state, summary: state.album } };
      if (!state.album.enabled && !state.me.isHost) return { view: { status: "gone", ...albumGoneWords("off"), state } };
      return { view: { status: "ready", state }, feed: await openFeed(state, state.album) };
    }

    Promise.all([load(), eventRead]).then(
      ([next, info]) => {
        if (cancelled) {
          next.feed?.dispose();
          return;
        }
        setEvent(info);
        setFeed(next.feed ?? null);
        setResult({ attempt, view: next.view });
        pendingFocus.current ??= "heading";
        // `?photo=`: the viewer opens on it, once, if it's on the first page.
        const photos = next.feed?.getSnapshot().photos ?? [];
        const index = initialPhotoId && !openedInitial.current ? photos.findIndex((p) => p.photoId === initialPhotoId) : -1;
        if (index >= 0 && initialPhotoId) {
          openedInitial.current = true;
          viewerOrigin.current = initialPhotoId;
          setViewer({ photoId: initialPhotoId, index });
        }
      },
      (err: unknown) => {
        if (cancelled) return;
        setFeed(null);
        const outcome = albumLoadOutcome(albumFailure(err, "read"));
        setResult({ attempt, view: outcome.status === "gone" ? { status: "gone", ...albumGoneWords(outcome.reason) } : outcome });
        pendingFocus.current ??= "heading";
      },
    );
    return () => {
      cancelled = true;
    };
  }, [eventId, slug, getToken, attempt, initialPhotoId, openFeed]);

  // Focus once the render that needs it has committed.
  useEffect(() => {
    const focus = pendingFocus.current;
    if (!focus) return;
    let target: HTMLElement | null = null;
    if (focus === "heading") target = headingRef.current;
    else if (focus === "tray") target = trayRef.current ?? addButtonRef.current ?? headingRef.current;
    else if (focus === "add") target = addButtonRef.current ?? headingRef.current;
    else if (focus === "counter") target = counterRef.current ?? headingRef.current;
    else if (focus === "photo-options") {
      target = counterRef.current?.closest("dialog")?.querySelector<HTMLElement>("[data-photo-options]") ?? counterRef.current ?? headingRef.current;
    } else if ("element" in focus) target = focus.element.isConnected ? focus.element : headingRef.current;
    else target = gridRef.current?.querySelector<HTMLElement>(`[data-photo-id="${CSS.escape(focus.photoId)}"]`) ?? headingRef.current;
    if (target) {
      pendingFocus.current = null;
      target.focus({ preventScroll: focus === "heading" });
    }
  });

  // Online and offline.
  useEffect(() => {
    const sync = () => {
      const online = !browserOffline();
      feedRef.current?.setOnline(online);
      if (online) void feedRef.current?.poll();
    };
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const summary = snap.summary;
  const ready = view.status === "ready" && feed !== null && snap.loaded && summary !== null;

  // New photos, removals and fresh links, while the page is visible.
  useVisibleInterval(() => feed?.poll(), ALBUM_POLL_MS, { enabled: ready && !snap.offline && !snap.sessionExpired });

  // Older photos: `focusFirst` (the button) puts focus on the first new one and says how many.
  const loadMore = useCallback(
    async (focusFirst: boolean): Promise<EventPhoto[] | null> => {
      const current = feedRef.current;
      if (!current) return null;
      const added = await current.loadOlder();
      if (added && focusFirst) {
        if (added[0]) pendingFocus.current = { photoId: added[0].photoId };
        announce(added.length === 0 ? "No more photos." : `${photosText(added.length)} more loaded.`);
      }
      return added;
    },
    [announce],
  );

  // More load by themselves as the end of the grid scrolls into view (not after a failure: that waits for Try again).
  useEffect(() => {
    const sentinel = moreRef.current;
    if (!ready || !snap.hasMore || snap.loadingOlder || snap.olderFailure || !sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore(false);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [ready, snap.hasMore, snap.loadingOlder, snap.olderFailure, loadMore]);

  // ---------------------------------------------------------------------------------------------------------------
  // Adding photos

  function startPicking() {
    if (!summary) return;
    const limit = pickLimit(summary);
    if (limit === 0) {
      // Shown, and said once as an alert (the line itself isn't live, so it isn't said twice).
      const words = noRoomText(summary);
      setNoRoom(words);
      sayAlert(words);
      return;
    }
    setNoRoom(null);
    inputRef.current?.click();
  }

  function releasePreview(url: string | null) {
    if (!url) return;
    URL.revokeObjectURL(url);
    previewUrls.current.delete(url);
  }

  function onPicked(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.currentTarget.files ?? []);
    e.currentTarget.value = "";
    if (!summary || files.length === 0) return;
    const limit = pickLimit(summary);
    const kept = files.slice(0, limit);
    setPickNotice(files.length > limit ? overLimitText(limit) : null);
    reviewAdded.current = false;
    const list = kept.map((file) => ({ key: crypto.randomUUID(), file, preview: null, caption: "" }));
    setPicked(list);
    // Small pictures for the rows, made one by one after the sheet opens (never the full originals).
    for (const photo of list) {
      void photoPreview(photo.file).then((url) => {
        if (!url) return;
        if (!pickedRef.current.some((p) => p.key === photo.key)) {
          URL.revokeObjectURL(url);
          return;
        }
        previewUrls.current.add(url);
        setPicked((current) => current.map((p) => (p.key === photo.key ? { ...p, preview: url } : p)));
      });
    }
  }

  function closeReview() {
    if (picked.length === 0) return;
    for (const photo of picked) releasePreview(photo.preview);
    setPicked([]);
    setPickNotice(null);
    if (!reviewAdded.current) pendingFocus.current = "add";
  }

  function addPicked() {
    const batch = picked.map((p) => ({ file: p.file, name: p.file.name, caption: p.caption, preview: p.preview }));
    // The tray owns their pictures now (the queue releases them).
    for (const photo of picked) if (photo.preview) previewUrls.current.delete(photo.preview);
    reviewAdded.current = true;
    setPicked([]);
    setPickNotice(null);
    queue.start(batch);
    announce(`Adding ${photosText(batch.length)}.`);
    pendingFocus.current = "tray";
  }

  function cancelUploads() {
    const { finishing } = queue.cancel();
    announce(finishing > 0 ? ALBUM_UPLOAD_WORDS.finishing(finishing) : ALBUM_UPLOAD_WORDS.cancelled);
    // Cancel goes with the photos it stopped: focus moves to what's left of the tray, else Add photos.
    pendingFocus.current = queue.getSnapshot().items.length > 0 ? "tray" : "add";
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The viewer

  const photos = snap.photos;
  const total = Math.max(summary?.photoCount ?? 0, photos.length);
  const viewerIndex = viewer ? photos.findIndex((p) => p.photoId === viewer.photoId) : -1;
  const viewerPhoto = viewerIndex >= 0 ? photos[viewerIndex] : null;
  const position = viewer ? (viewerIndex >= 0 ? viewerIndex : Math.min(viewer.index, Math.max(0, photos.length - 1))) : 0;
  const isHost = view.status === "ready" ? view.state.me.isHost : false;

  function openViewer(photo: EventPhoto) {
    viewerOrigin.current = photo.photoId;
    setViewer({ photoId: photo.photoId, index: photos.indexOf(photo) });
  }

  function closeViewer() {
    if (!viewer) return;
    setViewer(null);
    const origin = viewerOrigin.current;
    viewerOrigin.current = null;
    pendingFocus.current = origin && photos.some((p) => p.photoId === origin) ? { photoId: origin } : "heading";
  }

  function showAt(index: number) {
    const photo = photos[index];
    if (!photo) return;
    setViewer({ photoId: photo.photoId, index });
    viewerOrigin.current = photo.photoId;
    announce(`${index + 1} of ${Math.max(total, index + 1)}`);
  }

  async function next() {
    if (position + 1 < photos.length) return showAt(position + 1);
    const more = await loadMore(false);
    const first = more?.[0];
    if (first) {
      viewerOrigin.current = first.photoId;
      setViewer({ photoId: first.photoId, index: position + 1 });
      announce(`${position + 2} of ${Math.max(total, position + 2)}`);
    }
  }

  /**
   * Before photos leave (deleted, blocked, hidden by a report): the viewer on one of them moves to the next photo
   * still here, else the one before, with focus on the counter; with none left it closes (focus to the heading).
   */
  function beforeRemoval(gone: (photo: EventPhoto) => boolean) {
    if (!viewer || !viewerPhoto || !gone(viewerPhoto)) return;
    const rest = photos.filter((p) => !gone(p));
    const after = photos.slice(position + 1).find((p) => !gone(p));
    const before = photos.slice(0, position).reverse().find((p) => !gone(p));
    const target = after ?? before;
    if (!target) {
      setViewer(null);
      viewerOrigin.current = null;
      pendingFocus.current = "heading";
      return;
    }
    viewerOrigin.current = target.photoId;
    setViewer({ photoId: target.photoId, index: rest.indexOf(target) });
    pendingFocus.current = "counter";
  }

  async function download(photo: EventPhoto): Promise<string | null> {
    try {
      const link = await getAlbumPhotoDownload(eventId, photo.photoId, getToken);
      const anchor = document.createElement("a");
      anchor.href = link.url;
      anchor.download = link.filename;
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      announce("Download started.");
      return null;
    } catch (err) {
      const text = albumErrorText(err, "download");
      sayAlert(text);
      return text;
    }
  }

  async function hide(photo: EventPhoto) {
    try {
      await hideAlbumPhoto(eventId, photo.photoId, {}, getToken);
      feedRef.current?.hidHere(photo.photoId);
      announce("Photo hidden.");
    } catch (err) {
      sayAlert(albumErrorText(err, "moderate"));
    }
  }

  async function unhide(photo: EventPhoto) {
    try {
      await unhideAlbumPhoto(eventId, photo.photoId, {}, getToken);
      feedRef.current?.unhidHere(photo.photoId);
      // The Unhide button goes with the mark: focus to Photo options.
      if (viewer) pendingFocus.current = "photo-options";
      announce("Photo unhidden.");
    } catch (err) {
      const failure = albumFailure(err, "moderate");
      if (failure.kind === "hidden_by_sheltuh") feedRef.current?.markHiddenBySheltuh(photo.photoId);
      sayAlert(albumFailureText(failure));
    }
  }

  function openStep(nextStep: PhotoStep, opener: HTMLElement | null) {
    stepOpener.current = opener;
    setStep(nextStep);
  }

  function closeStep() {
    if (!step) return;
    setStep(null);
    const leaving = leavesOnClose.current;
    leavesOnClose.current = null;
    if (leaving) {
      beforeRemoval((p) => p.photoId === leaving);
      feedRef.current?.removeWhere((p) => p.photoId === leaving);
      if (viewer) return;
    }
    const opener = stepOpener.current;
    stepOpener.current = null;
    if (opener?.isConnected) pendingFocus.current = { element: opener };
    else if (!viewer) pendingFocus.current = "heading";
  }

  function photoMenu(photo: EventPhoto): ChatMenuItem[] {
    const icon = (Icon: typeof FlagIcon) => <Icon className="size-5 shrink-0" />;
    const report: ChatMenuItem = { key: "report", label: "Report photo", icon: icon(FlagIcon), onSelect: (opener) => openStep({ kind: "report", photo }, opener) };
    if (photo.fromYou) {
      return [{ key: "delete", label: "Delete photo", icon: icon(TrashIcon), danger: true, onSelect: (opener) => openStep({ kind: "delete", photo }, opener) }];
    }
    if (isHost) {
      return photo.hidden
        ? [{ key: "unhide", label: "Unhide photo", icon: icon(EyeIcon), keepFocus: true, onSelect: () => void unhide(photo) }]
        : [{ key: "hide", label: "Hide photo", icon: icon(HideIcon), keepFocus: true, onSelect: () => void hide(photo) }, report];
    }
    return [report];
  }

  const stepHandlers: PhotoStepHandlers = {
    async onReport(photo, reason: PhotoReportReason, details): Promise<StepResult> {
      try {
        await reportAlbumPhoto({ albumPhotoId: photo.photoId, reason, ...(details ? { details } : {}) }, getToken);
      } catch (err) {
        const failure = albumFailure(err, "report");
        if (failure.kind === "session") return SESSION_ENDED;
        return albumFailureText(failure);
      }
      const hidden = eventAlbumReportHidesAtOnce(reason);
      if (hidden) {
        if (isHost) feedRef.current?.markHidden(photo.photoId, true);
        else leavesOnClose.current = photo.photoId;
      }
      setStep({ kind: "reported", photo, hidden });
      return null;
    },
    async onDelete(photo): Promise<StepResult> {
      try {
        await deleteAlbumPhoto(eventId, photo.photoId, getToken);
      } catch (err) {
        const failure = albumFailure(err, "delete");
        // Already gone is what they wanted; anything else (under review, offline) stays in the sheet.
        if (failure.kind !== "gone") return albumFailureText(failure);
      }
      stepOpener.current = null;
      setStep(null);
      beforeRemoval((p) => p.photoId === photo.photoId);
      feedRef.current?.deleted(photo.photoId);
      if (!viewer) pendingFocus.current = "heading";
      announce("Photo deleted.");
      return null;
    },
    async onBlock(photo): Promise<StepResult> {
      const who = photo.uploader;
      try {
        await blockMember({ chatMemberId: who.chatMemberId }, getToken);
      } catch (err) {
        const failure = albumFailure(err, "block");
        if (failure.kind !== "gone") return albumFailureText(failure);
        // Not in the chat any more: nothing to block.
        closeStep();
        return null;
      }
      const theirs = (p: EventPhoto) => !p.fromYou && p.uploader.chatMemberId === who.chatMemberId;
      leavesOnClose.current = null;
      stepOpener.current = null;
      setStep(null);
      beforeRemoval(theirs);
      feedRef.current?.removeWhere(theirs);
      if (!viewer) pendingFocus.current = "heading";
      announce(`${who.displayName} blocked.`);
      return null;
    },
    go(nextStep) {
      setStep(nextStep);
    },
    canBlockAfterReport: (photo) => !isHost && !photo.uploader.isHost && !photo.fromYou,
    async onSetAlbumEnabled(enabled): Promise<StepResult> {
      try {
        const settings = await setEventAlbumSettings(eventId, enabled, getToken);
        feedRef.current?.setSummary({ enabled: settings.enabled, locked: settings.locked });
        announce(settings.enabled ? "Photos are on." : "Photos are off.");
        return null;
      } catch (err) {
        return albumErrorText(err, "settings");
      }
    },
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Rendering

  const chatHref = eventChatHref(eventId, slug);
  const back = <BackLink href={chatHref}>Back to the chat</BackLink>;
  const heading = (
    <h1 ref={headingRef} tabIndex={-1} className="heading-page break-words focus:outline-none!">
      Photos
    </h1>
  );
  const meta = (count: number | null) =>
    [event?.title, event ? formatEventDateShort(event.startsAt, event.timeZone) : null, count !== null ? photosText(count) : null]
      .filter(Boolean)
      .join(" · ");

  let body: ReactNode;
  if (view.status === "loading" || (view.status === "ready" && !ready)) {
    body = (
      <div aria-busy="true" className="flex flex-col gap-6">
        {back}
        <h1 className="sr-only">Photos</h1>
        <p className="sr-only">Loading photos</p>
        <div aria-hidden="true" className="flex flex-col gap-2">
          <span className="h-10 w-40 rounded-control bg-surface" />
          <span className="h-5 w-64 max-w-full rounded-control bg-surface" />
        </div>
        <div aria-hidden="true" className="-mx-4 grid grid-cols-3 gap-1 md:mx-0 md:grid-cols-4 md:gap-2 lg:grid-cols-5 xl:grid-cols-6">
          {Array.from({ length: 12 }, (_, i) => (
            <span key={i} className="aspect-square bg-surface" />
          ))}
        </div>
      </div>
    );
  } else if (view.status === "session") {
    body = (
      <div className="flex flex-col items-start gap-6">
        {back}
        <h1 ref={headingRef} tabIndex={-1} className="heading-h4 outline-offset-2">
          Your session has expired
        </h1>
        <p className="body-s max-w-md">Sign in again to see the photos.</p>
        <InlineReauth expectedAccount={owner} onSignedIn={() => setAttempt((n) => n + 1)} />
      </div>
    );
  } else if (view.status === "error") {
    body = (
      <div className="flex flex-col items-start gap-6">
        {back}
        <h1 ref={headingRef} tabIndex={-1} className="heading-h4 outline-offset-2">
          Couldn&rsquo;t load the photos
        </h1>
        <Notice tone="danger" role="alert">
          {view.message}
        </Notice>
        <Button variant="outline" size="sm" className={THREAD_ACTION_CLASS} onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </Button>
      </div>
    );
  } else if (view.status === "gone") {
    body = (
      <div className="flex flex-col items-start gap-6">
        {back}
        <div className="flex flex-col gap-3">
          <h1 ref={headingRef} tabIndex={-1} className="heading-h4 outline-offset-2">
            {view.title}
          </h1>
          <p className="body-s max-w-md text-muted">{view.line}</p>
        </div>
        {event && (
          <Link href={`/events/${event.slug}`} className={`${CHAT_TEXT_BUTTON_CLASS} body-s`}>
            Back to the event
          </Link>
        )}
      </div>
    );
  } else if (view.status === "outside") {
    const open = new Date().getTime() < Date.parse(view.summary.uploadsCloseAt);
    body = (
      <div className="flex flex-col gap-6">
        {back}
        <div className="flex flex-col gap-2">
          {heading}
          {event && <p className="font-mono text-sm leading-5 text-muted">{meta(null)}</p>}
        </div>
        <p className="body-m max-w-xl">Photos are for people in the event&rsquo;s chat. Join it to see them{open ? " and add yours" : ""}.</p>
        <ButtonLink href={chatHref} variant="signal" size="lg" className="w-full sm:w-auto sm:self-start">
          {open ? "Join to add photos" : "Join to see photos"}
        </ButtonLink>
      </div>
    );
  } else if (summary) {
    const adding = canAdd(summary);
    const options: ChatMenuItem[] = [
      ...(isHost ? [{ key: "settings", label: "Album settings", onSelect: (opener: HTMLButtonElement | null) => openStep({ kind: "settings" }, opener) }] : []),
      { key: "rules", label: "Community rules", onSelect: (opener: HTMLButtonElement | null) => openStep({ kind: "rules" }, opener) },
    ];
    const statusLine = snap.offline
      ? ALBUM_FEED_WORDS.offline
      : snap.pollProblem === "unreachable"
        ? ALBUM_FEED_WORDS.unreachable
        : snap.pollProblem === "rate_limited"
          ? ALBUM_FEED_WORDS.rateLimited
          : "";
    const more = snap.olderFailure;
    body = (
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-4">
          {back}
          <ChatMenu
            label="Album options"
            items={options}
            buttonClassName={buttonClass("outline", "sm", `${THREAD_ACTION_CLASS} shrink-0 gap-2`)}
            buttonLabel="More album options"
            buttonContent={
              <>
                <MoreIcon className="size-4" />
                More
              </>
            }
          />
        </div>
        <div className="mt-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="flex min-w-0 flex-col gap-2">
            {heading}
            <p className="font-mono text-sm leading-5 text-muted">{meta(summary.photoCount ?? photos.length)}</p>
          </div>
          {adding && (
            <Button ref={addButtonRef} variant="signal" className="w-full gap-2 md:w-auto md:shrink-0" onClick={startPicking}>
              <PlusIcon className="size-5" />
              Add photos
            </Button>
          )}
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={PICKER_ACCEPT}
          onChange={onPicked}
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
        />
        {noRoom && <p className="body-s mt-3">{noRoom}</p>}
        <p className="body-s mt-4 text-muted">{albumNotice(summary, new Date(), timeZone)}</p>
        {isHost && !summary.enabled && <p className="body-s mt-2">Photos are off. People in the chat can&rsquo;t see or add them.</p>}
        {/* The connection, said politely as it changes (always here, so the change is heard). */}
        <p role="status" className="mt-2 text-xs text-muted empty:hidden">
          {statusLine}
        </p>
        {snap.sessionExpired && (
          <div className="mt-4 border-l-2 border-danger py-1 pl-4 text-sm">
            <p>Your session has expired. Sign in again to see new photos.</p>
            <InlineReauth
              expectedAccount={owner}
              onSignedIn={() => {
                feedRef.current?.signedIn();
                announce("Signed in again.");
              }}
            />
          </div>
        )}
        {uploads.items.length > 0 && (
          <div className="mt-4">
            <Uploads
              snapshot={uploads}
              regionRef={trayRef}
              owner={owner}
              onCancel={cancelUploads}
              onRetry={(id) => queue.retry(id)}
              onRetryAll={() => queue.retryFailed()}
              onSignedIn={() => queue.retryFailed()}
            />
          </div>
        )}
        <div className="mt-6">
          {photos.length === 0 ? (
            <div className="mt-10 flex flex-col items-center gap-4 text-center">
              <p aria-hidden="true" className="display-m">
                NO PHOTOS YET
              </p>
              <p className="sr-only">No photos yet</p>
              <p className="body-s text-muted">{emptyLine(summary, new Date())}</p>
            </div>
          ) : (
            <AlbumGrid
              photos={photos}
              total={total}
              onOpen={openViewer}
              onLinkFailed={(photo, fromUser) => feedRef.current?.linkFailed(photo.photoId, { fromUser })}
              listRef={gridRef}
              label={`Photos from ${event?.title ?? "this event"}`}
            />
          )}
          <div ref={moreRef} className="mt-4 flex min-h-12 flex-col items-center justify-center gap-3">
            {/* Always here, so a failure (from the button or from scrolling) is said as it appears. */}
            <div role="alert" className="empty:hidden">
              {more && <Notice tone="danger">{`Couldn’t load more photos. ${albumFailureText(more)}`}</Notice>}
            </div>
            {snap.hasMore ? (
              <Button
                variant="outline"
                size="sm"
                aria-busy={snap.loadingOlder || undefined}
                className={THREAD_ACTION_CLASS}
                onClick={() => {
                  if (!snap.loadingOlder) void loadMore(true);
                }}
              >
                {snap.loadingOlder ? "Loading more photos…" : more ? "Try again" : "Load more photos"}
              </Button>
            ) : (
              photos.length > 0 && <p className="font-mono text-xs leading-4 text-muted">That&rsquo;s every photo.</p>
            )}
          </div>
        </div>
        <ReviewDialog
          photos={picked}
          notice={pickNotice}
          onCaption={(key, caption) => setPicked((list) => list.map((p) => (p.key === key ? { ...p, caption } : p)))}
          onRemove={(key) => {
            const gone = picked.find((p) => p.key === key);
            releasePreview(gone?.preview ?? null);
            const rest = picked.filter((p) => p.key !== key);
            if (rest.length === 0) pendingFocus.current = "add";
            setPicked(rest);
          }}
          onAdd={addPicked}
          onClose={closeReview}
        />
        <Lightbox
          open={viewer !== null}
          photo={viewerPhoto}
          position={position}
          total={total}
          hasPrevious={position > 0}
          hasNext={position + 1 < photos.length || snap.hasMore}
          onPrevious={() => showAt(position - 1)}
          onNext={() => void next()}
          onClose={closeViewer}
          menuFor={photoMenu}
          onDownload={download}
          onUnhide={isHost ? (photo) => void unhide(photo) : undefined}
          hiddenNote={
            viewerPhoto
              ? snap.hiddenBySheltuh.has(viewerPhoto.photoId)
                ? "Sheltüh hid it."
                : snap.hiddenHere.has(viewerPhoto.photoId)
                  ? "You hid it."
                  : undefined
              : undefined
          }
          timeZone={timeZone}
          announcements={{ status: announcement, alert }}
          counterRef={counterRef}
          onLinkFailed={(photo) => feedRef.current?.linkFailed(photo.photoId)}
        />
        <PhotoSteps step={step} onClose={closeStep} handlers={stepHandlers} album={{ enabled: summary.enabled, locked: summary.locked }} owner={owner} />
      </div>
    );
  }

  return (
    <>
      {body}
      {/* Once, outside the switch above. While the viewer is open the page is inert, so it says things itself. */}
      <p role="status" className="sr-only">
        <span key={announcement.n}>{viewer ? "" : announcement.text}</span>
      </p>
      <p role="alert" className="sr-only">
        <span key={alert.n}>{viewer ? "" : alert.text}</span>
      </p>
    </>
  );
}
