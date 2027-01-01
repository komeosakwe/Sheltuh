"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent, type ReactNode } from "react";
import InlineReauth from "@/components/auth/InlineReauth";
import ChatMenu, { type ChatMenuItem } from "@/components/event-chat/ChatMenu";
import { EyeIcon, FlagIcon, HideIcon, MoreIcon, PlusIcon, TrashIcon } from "@/components/event-chat/ChatIcons";
import { SESSION_ENDED, type StepResult } from "@/components/event-chat/ChatSteps";
import { goneFor, goneWords } from "@/components/event-chat/chat-outcomes";
import { browserOffline } from "@/components/event-chat/feed-errors";
import { CHAT_TEXT_BUTTON_CLASS, errorCode, eventChatHref } from "@/components/event-chat/shared";
import { isSessionExpired, THREAD_ACTION_CLASS } from "@/components/messages/shared";
import BackLink from "@/components/ui/BackLink";
import { Button, buttonClass, ButtonLink } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Section";
import { ApiError, type GetToken } from "@/lib/api/client";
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
import { getPublicEventBySlug } from "@/lib/api/public-events";
import type { EventAlbumPage, EventAlbumSummary, EventChatState, EventPhoto, PhotoReportReason } from "@/lib/api/types";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";
import { EVENT_ALBUM_UPLOAD_TYPES } from "@/lib/event-album-rules";
import { formatEventDateShort } from "@/lib/format";
import { PLATFORM_TIME_ZONE } from "@/lib/time-zones";
import { useVisibleInterval } from "@/lib/use-visible-interval";
import AlbumGrid from "./AlbumGrid";
import {
  SESSION_ACTION,
  actionText,
  albumGoneWords,
  albumLoadFailure,
  albumNotice,
  albumShown,
  canAdd,
  emptyLine,
  noRoomText,
  overLimitText,
  photosText,
  pickLimit,
} from "./album-words";
import Lightbox from "./Lightbox";
import PhotoSteps, { hidesAtOnce, type PhotoStep, type PhotoStepHandlers } from "./PhotoSteps";
import ReviewDialog, { type PickedPhoto } from "./ReviewDialog";
import { shrinkPhoto } from "./shrink-photo";
import { AlbumUploadQueue, EMPTY_UPLOADS } from "./upload-queue";
import Uploads from "./Uploads";

/** New photos and removals are read this often while the album is on screen. */
export const ALBUM_POLL_MS = 60_000;
/** "12 photos added" stays this long, then the tray folds away. */
const DONE_SHOWN_MS = 4000;
/** What the file picker offers: the album's types, plus HEIC (refused with its own reason where it can't be opened). */
const PICKER_ACCEPT = [...EVENT_ALBUM_UPLOAD_TYPES, "image/heic", "image/heif"].join(",");
const REPORT_FAILED = "Couldn’t send the report. Try again.";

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

interface Album {
  photos: EventPhoto[];
  summary: EventAlbumSummary;
  hasMore: boolean;
  nextAfter?: number;
  serverTime: string;
}

type Focus = "heading" | "tray" | { photoId: string } | { element: HTMLElement } | "counter";

const newestFirst = (a: EventPhoto, b: EventPhoto) => b.seq - a.seq;

function merge(current: readonly EventPhoto[], added: readonly EventPhoto[]): EventPhoto[] {
  const byId = new Map(current.map((p) => [p.photoId, p]));
  for (const photo of added) byId.set(photo.photoId, photo);
  return [...byId.values()].sort(newestFirst);
}

/**
 * An event's photos (docs/design/event-chat.md §5.9 to §5.14; the API is lib/api/event-album.ts, "Event album" in
 * docs/architecture.md). Reads the chat's state (who they are in it, the album's summary) and the event (its title and
 * time zone), then the newest 60 photos, and every minute while the page is visible the ones added since and the ones
 * removed (a host keeps the ones they hid here, marked). Older pages load from a button (and by themselves as it
 * scrolls into view). Someone not in the chat is sent to join it; an album that's off, deleted or not there says so.
 *
 * Adding photos: the picker (at most 10, and what's left of the member's 30 and the album's 1,000), a review with
 * optional captions, then the tray (AlbumUploadQueue: shrunk in the browser, two at a time, per-photo retry). The
 * viewer (Lightbox) pages through what's loaded (loading more at the end), with Download, and Photo options: Report,
 * the host's Hide and Unhide, Delete for your own. The host's "Photos on" is in Album options (and the chat's
 * settings). Announcements go to the page's one polite and one alert region, or the viewer's own while it's open (the
 * page is inert under it).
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
  const [album, setAlbum] = useState<Album | null>(null);
  const { owner } = useAccountOwner();

  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [pollProblem, setPollProblem] = useState<"unreachable" | "session" | null>(null);
  const [offline, setOffline] = useState(browserOffline);
  const [viewer, setViewer] = useState<{ photoId: string; index: number } | null>(null);
  const [step, setStep] = useState<PhotoStep | null>(null);
  const [picked, setPicked] = useState<PickedPhoto[]>([]);
  const [pickNotice, setPickNotice] = useState<string | null>(null);
  const [noRoom, setNoRoom] = useState<string | null>(null);
  /** Photos this host hid here: a poll's removals list them, but they stay on the host's screen, marked. */
  const [hidHere, setHidHere] = useState<ReadonlySet<string>>(new Set());
  /** Photos the host learned Sheltüh hid (Unhide said `hidden_by_sheltuh`). */
  const [sheltuhHidden, setSheltuhHidden] = useState<ReadonlySet<string>>(new Set());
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
  const pendingFocus = useRef<Focus | null>(null);
  /** The tile the viewer was opened from, for focus to go back to. */
  const viewerOrigin = useRef<string | null>(null);
  /** Where focus goes when the sheet closes. */
  const stepOpener = useRef<HTMLElement | null>(null);
  /** A photo reported in a way that hides it (for a member): it leaves once the done step closes. */
  const leavesOnClose = useRef<string | null>(null);
  const reviewAdded = useRef(false);
  const albumRef = useRef<Album | null>(null);
  const generation = useRef(0);
  const openedInitial = useRef(false);

  useEffect(() => {
    albumRef.current = album;
  });

  // The uploads, kept across renders; stopped when the page goes.
  const [queue] = useState(
    () =>
      new AlbumUploadQueue({
        prepare: (file) => shrinkPhoto(file),
        createUpload: (input) => createAlbumUpload(eventId, input, getToken),
        put: (upload, blob, options) => putAlbumUploadWithProgress(upload, blob, options),
        add: (input) => addAlbumPhoto(eventId, input, getToken),
        preview: (file) => (typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null),
        release: (url) => URL.revokeObjectURL(url),
        newId: () => crypto.randomUUID(),
      }),
  );
  const uploads = useSyncExternalStore(queue.subscribe, queue.getSnapshot, () => EMPTY_UPLOADS);
  useEffect(() => {
    queue.reopen();
    return () => queue.dispose();
  }, [queue]);

  // What the uploads tell the page, set afresh each render (so it sees the current state).
  useEffect(() => {
    queue.listen({
      onAdded(photo) {
        setAlbum((current) => {
          if (!current) return current;
          const isNew = !current.photos.some((p) => p.photoId === photo.photoId);
          const s = current.summary;
          return {
            ...current,
            photos: merge(current.photos, [photo]),
            summary: isNew
              ? {
                  ...s,
                  photoCount: (s.photoCount ?? 0) + 1,
                  yourPhotoCount: s.yourPhotoCount + 1,
                  uploadsLeft: Math.max(0, s.uploadsLeft - 1),
                  canUpload: s.canUpload && s.uploadsLeft - 1 > 0,
                }
              : s,
          };
        });
      },
      onFinished({ added, failed }) {
        if (failed > 0) sayAlert(`${failed} couldn’t be added.`);
        else if (added > 0) announce(`${photosText(added)} added.`);
      },
    });
  });

  // "12 photos added" folds away after 4 s; failures stay until they're dealt with.
  useEffect(() => {
    if (uploads.running || uploads.items.length === 0 || uploads.failed > 0) return;
    const timer = setTimeout(() => queue.clear(), DONE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [uploads, queue]);

  useEffect(() => {
    if (event) document.title = `${event.title} photos — Messages — Sheltüh`;
  }, [event]);

  // First load (and Try again).
  useEffect(() => {
    let cancelled = false;
    generation.current += 1;
    const eventRead = slug
      ? getPublicEventBySlug(slug).then(
          (e): AlbumEvent | null =>
            e.eventId === eventId ? { slug: e.slug, title: e.title, startsAt: e.startsAt, timeZone: e.timeZone ?? PLATFORM_TIME_ZONE } : null,
          // The album works without it: the meta line just doesn't name the event.
          () => null,
        )
      : Promise.resolve(null);

    async function load(): Promise<{ view: View; album?: Album }> {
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
      const page = await getEventAlbum(eventId, getToken);
      return { view: { status: "ready", state }, album: albumFrom(page, page.album ?? state.album) };
    }

    Promise.all([load(), eventRead]).then(
      ([next, info]) => {
        if (cancelled) return;
        setEvent(info);
        setAlbum(next.album ?? null);
        setResult({ attempt, view: next.view });
        pendingFocus.current ??= "heading";
        // `?photo=`: the viewer opens on it, once, if it's on the first page.
        const index = next.album && initialPhotoId && !openedInitial.current ? next.album.photos.findIndex((p) => p.photoId === initialPhotoId) : -1;
        if (index >= 0 && initialPhotoId) {
          openedInitial.current = true;
          viewerOrigin.current = initialPhotoId;
          setViewer({ photoId: initialPhotoId, index });
        }
      },
      (err: unknown) => {
        if (cancelled) return;
        const failure = albumLoadFailure(err);
        setResult({
          attempt,
          view: failure.status === "gone" ? { status: "gone", ...albumGoneWords(failure.reason) } : failure,
        });
        pendingFocus.current ??= "heading";
      },
    );
    return () => {
      cancelled = true;
    };
  }, [eventId, slug, getToken, attempt, initialPhotoId]);

  // Focus once the render that needs it has committed.
  useEffect(() => {
    const focus = pendingFocus.current;
    if (!focus) return;
    let target: HTMLElement | null = null;
    if (focus === "heading") target = headingRef.current;
    else if (focus === "tray") target = trayRef.current ?? addButtonRef.current ?? headingRef.current;
    else if (focus === "counter") target = null;
    else if ("element" in focus) target = focus.element.isConnected ? focus.element : headingRef.current;
    else target = gridRef.current?.querySelector<HTMLElement>(`[data-photo-id="${CSS.escape(focus.photoId)}"]`) ?? headingRef.current;
    if (target) {
      pendingFocus.current = null;
      target.focus({ preventScroll: focus === "heading" });
    }
  });

  // Online and offline.
  useEffect(() => {
    const sync = () => setOffline(browserOffline());
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  const ready = view.status === "ready" && album !== null;

  /** Reads the newest page again from scratch (a `reload`, or a `since` that's too old). */
  const reloadNewest = useCallback(async () => {
    const page = await getEventAlbum(eventId, getToken);
    setAlbum((current) => (current ? albumFrom(page, page.album ?? current.summary) : current));
  }, [eventId, getToken]);

  // New photos and removals, while the page is visible.
  const poll = useCallback(async () => {
    const current = albumRef.current;
    if (!current || pollProblem === "session") return;
    const gen = generation.current;
    try {
      let page: EventAlbumPage = await getEventAlbum(eventId, getToken, { after: current.nextAfter ?? 0, since: current.serverTime });
      if (page.reload) {
        await reloadNewest();
        setPollProblem(null);
        return;
      }
      const added = [...page.items];
      // More added than one page holds: read on now.
      while (page.hasMore && page.nextAfter !== undefined) {
        page = await getEventAlbum(eventId, getToken, { after: page.nextAfter });
        added.push(...page.items);
      }
      if (gen !== generation.current) return;
      const removed = new Set(page.removedSince.length > 0 ? page.removedSince : []);
      setAlbum((a) => {
        if (!a) return a;
        const kept = merge(a.photos, added).filter((p) => !removed.has(p.photoId) || hidHere.has(p.photoId));
        return { ...a, photos: kept, nextAfter: page.nextAfter ?? a.nextAfter, serverTime: page.serverTime };
      });
      setPollProblem(null);
    } catch (err) {
      if (gen !== generation.current) return;
      if (isSessionExpired(err)) setPollProblem("session");
      else if (err instanceof ApiError && err.status === 400 && errorCode(err) === "since_out_of_range") await reloadNewest().catch(() => undefined);
      else if (err instanceof ApiError && (err.status === 404 || err.status === 409 || err.status === 403)) setAttempt((n) => n + 1);
      else setPollProblem("unreachable");
    }
  }, [eventId, getToken, hidHere, pollProblem, reloadNewest]);
  useVisibleInterval(poll, ALBUM_POLL_MS, { enabled: ready && !offline });

  // Older photos.
  const loadMore = useCallback(
    async (focusFirst: boolean): Promise<EventPhoto[] | null> => {
      const current = albumRef.current;
      const last = current?.photos.at(-1);
      if (!current || !current.hasMore || !last || moreBusy) return null;
      setMoreBusy(true);
      setMoreError(null);
      try {
        const page = await getEventAlbum(eventId, getToken, { before: last.seq });
        setAlbum((a) => (a ? { ...a, photos: merge(a.photos, page.items), hasMore: page.hasMore } : a));
        if (focusFirst && page.items[0]) pendingFocus.current = { photoId: page.items[0].photoId };
        if (focusFirst) announce(page.items.length === 0 ? "No more photos." : `${photosText(page.items.length)} more loaded.`);
        return page.items;
      } catch (err) {
        setMoreError(isSessionExpired(err) ? SESSION_ACTION : "Couldn’t load more photos.");
        return null;
      } finally {
        setMoreBusy(false);
      }
    },
    [eventId, getToken, moreBusy, announce],
  );

  // More load by themselves as the end of the grid scrolls into view.
  useEffect(() => {
    const sentinel = moreRef.current;
    if (!ready || !album?.hasMore || moreBusy || moreError || !sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore(false);
    });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [ready, album?.hasMore, moreBusy, moreError, loadMore]);

  // ---------------------------------------------------------------------------------------------------------------
  // Adding photos

  function startPicking() {
    if (!album) return;
    const limit = pickLimit(album.summary);
    if (limit === 0) {
      const words = noRoomText(album.summary);
      setNoRoom(words);
      sayAlert(words);
      return;
    }
    setNoRoom(null);
    inputRef.current?.click();
  }

  function onPicked(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!album || files.length === 0) return;
    const limit = pickLimit(album.summary);
    const kept = files.slice(0, limit);
    setPickNotice(files.length > limit ? overLimitText(limit) : null);
    reviewAdded.current = false;
    setPicked(
      kept.map((file) => ({
        key: crypto.randomUUID(),
        file,
        preview: typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : null,
        caption: "",
      })),
    );
  }

  function releasePicked(photos: readonly PickedPhoto[]) {
    for (const photo of photos) if (photo.preview) URL.revokeObjectURL(photo.preview);
  }

  function closeReview() {
    if (picked.length === 0) return;
    releasePicked(picked);
    setPicked([]);
    setPickNotice(null);
    if (!reviewAdded.current) pendingFocus.current = { element: addButtonRef.current ?? document.body };
  }

  function addPicked() {
    const batch = picked.map((p) => ({ file: p.file, caption: p.caption }));
    reviewAdded.current = true;
    releasePicked(picked);
    setPicked([]);
    setPickNotice(null);
    queue.start(batch);
    announce(`Adding ${photosText(batch.length)}.`);
    pendingFocus.current = "tray";
  }

  // ---------------------------------------------------------------------------------------------------------------
  // The viewer

  const photos = album?.photos ?? [];
  const total = Math.max(album?.summary.photoCount ?? 0, photos.length);
  const viewerIndex = viewer ? photos.findIndex((p) => p.photoId === viewer.photoId) : -1;
  const viewerPhoto = viewerIndex >= 0 ? photos[viewerIndex] : null;
  const position = viewer ? (viewerIndex >= 0 ? viewerIndex : Math.min(viewer.index, Math.max(0, photos.length - 1))) : 0;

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

  /** After the open photo left (deleted, or hidden by a report): the next one, else the one before, else close. */
  function afterRemoval(photoId: string) {
    if (viewer?.photoId !== photoId) return;
    const rest = photos.filter((p) => p.photoId !== photoId);
    const at = Math.min(position, rest.length - 1);
    if (at < 0) {
      setViewer(null);
      viewerOrigin.current = null;
      pendingFocus.current = "heading";
      return;
    }
    viewerOrigin.current = rest[at].photoId;
    setViewer({ photoId: rest[at].photoId, index: at });
  }

  function dropPhoto(photoId: string, yours: boolean) {
    afterRemoval(photoId);
    setAlbum((a) => {
      if (!a) return a;
      const s = a.summary;
      return {
        ...a,
        photos: a.photos.filter((p) => p.photoId !== photoId),
        summary: {
          ...s,
          photoCount: s.photoCount === null ? null : Math.max(0, s.photoCount - 1),
          ...(yours ? { yourPhotoCount: Math.max(0, s.yourPhotoCount - 1), uploadsLeft: s.uploadsLeft + 1 } : {}),
        },
      };
    });
  }

  function markHidden(photoId: string, hidden: boolean) {
    setAlbum((a) =>
      a
        ? {
            ...a,
            photos: a.photos.map((p) => {
              if (p.photoId !== photoId) return p;
              if (hidden) return { ...p, hidden: true as const };
              const shown = { ...p };
              delete shown.hidden;
              return shown;
            }),
          }
        : a,
    );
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
      const text =
        err instanceof ApiError && err.status === 429
          ? "You’re looking at photos very often. Try again in a few minutes."
          : err instanceof ApiError && err.status === 404
            ? "This photo isn’t available any more."
            : actionText(err, "Couldn’t download it. Try again.");
      sayAlert(text);
      return text;
    }
  }

  async function hide(photo: EventPhoto) {
    try {
      await hideAlbumPhoto(eventId, photo.photoId, {}, getToken);
      setHidHere((ids) => new Set(ids).add(photo.photoId));
      markHidden(photo.photoId, true);
      announce("Photo hidden.");
    } catch (err) {
      sayAlert(actionText(err, "Couldn’t change that. Try again."));
    }
  }

  async function unhide(photo: EventPhoto) {
    try {
      await unhideAlbumPhoto(eventId, photo.photoId, {}, getToken);
      setHidHere((ids) => {
        const next = new Set(ids);
        next.delete(photo.photoId);
        return next;
      });
      markHidden(photo.photoId, false);
      announce("Photo unhidden.");
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        if (errorCode(err) === "hidden_by_sheltuh") setSheltuhHidden((ids) => new Set(ids).add(photo.photoId));
        sayAlert(err.message);
      } else sayAlert(actionText(err, "Couldn’t change that. Try again."));
    }
  }

  const isHost = view.status === "ready" ? view.state.me.isHost : false;

  function openStep(next: PhotoStep, opener: HTMLElement | null) {
    stepOpener.current = opener;
    setStep(next);
  }

  function closeStep() {
    if (!step) return;
    setStep(null);
    const leaving = leavesOnClose.current;
    leavesOnClose.current = null;
    if (leaving) dropPhoto(leaving, false);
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
        if (isSessionExpired(err)) return SESSION_ENDED;
        if (err instanceof ApiError && err.status === 429) return "You’ve sent a lot of reports today. Try again tomorrow.";
        if (err instanceof ApiError && err.status === 400 && err.fieldErrors?.reason) return "Choose a reason.";
        if (err instanceof ApiError && err.status === 400 && err.fieldErrors?.details) return err.fieldErrors.details;
        if (err instanceof ApiError && err.status === 404) return "This photo isn’t available any more.";
        return REPORT_FAILED;
      }
      const hidden = hidesAtOnce(reason);
      if (hidden) {
        if (isHost) markHidden(photo.photoId, true);
        else leavesOnClose.current = photo.photoId;
      }
      setStep({ kind: "reported", photo, hidden });
      return null;
    },
    async onDelete(photo): Promise<StepResult> {
      try {
        await deleteAlbumPhoto(eventId, photo.photoId, getToken);
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) return actionText(err, "Couldn’t delete it. Try again.");
      }
      stepOpener.current = null;
      setStep(null);
      dropPhoto(photo.photoId, true);
      if (!viewer) pendingFocus.current = "heading";
      announce("Photo deleted.");
      return null;
    },
    async onSetAlbumEnabled(enabled): Promise<StepResult> {
      try {
        const settings = await setEventAlbumSettings(eventId, enabled, getToken);
        setAlbum((a) => (a ? { ...a, summary: { ...a.summary, enabled: settings.enabled, locked: settings.locked } } : a));
        announce(settings.enabled ? "Photos are on." : "Photos are off.");
        return null;
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && errorCode(err) === "chat_locked") return "This chat is paused by Sheltüh.";
        return actionText(err, "Couldn’t change that. Try again.");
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
  if (view.status === "loading") {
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
  } else if (album) {
    const { summary } = album;
    const adding = canAdd(summary);
    const options: ChatMenuItem[] = [
      ...(isHost ? [{ key: "settings", label: "Album settings", onSelect: (opener: HTMLButtonElement | null) => openStep({ kind: "settings" }, opener) }] : []),
      { key: "rules", label: "Community rules", onSelect: (opener: HTMLButtonElement | null) => openStep({ kind: "rules" }, opener) },
    ];
    const statusLine = offline
      ? "You’re offline. New photos show when you’re back."
      : pollProblem === "unreachable"
        ? "Can’t reach Sheltüh. Trying again."
        : null;
    body = (
      <div className="flex flex-col">
        <div className="flex items-center justify-between gap-4">
          {back}
          <ChatMenu
            label="Album options"
            items={options}
            buttonClassName={buttonClass("outline", "sm", `${THREAD_ACTION_CLASS} shrink-0 gap-2`)}
            buttonLabel="Album options"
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
        {noRoom && (
          <p role="status" className="body-s mt-3">
            {noRoom}
          </p>
        )}
        <p className="body-s mt-4 text-muted">{albumNotice(summary, new Date(), timeZone)}</p>
        {isHost && !summary.enabled && (
          <p className="body-s mt-2">Photos are off. People in the chat can&rsquo;t see or add them.</p>
        )}
        {statusLine && <p className="mt-2 text-xs text-muted">{statusLine}</p>}
        {pollProblem === "session" && (
          <div className="mt-4 border-l-2 border-danger py-1 pl-4 text-sm">
            <p>Your session has expired. Sign in again to see new photos.</p>
            <InlineReauth
              expectedAccount={owner}
              onSignedIn={() => {
                setPollProblem(null);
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
              onCancel={() => {
                queue.cancel();
                announce("Stopped adding photos.");
              }}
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
            <AlbumGrid photos={photos} total={total} onOpen={openViewer} listRef={gridRef} label={`Photos from ${event?.title ?? "this event"}`} />
          )}
          <div ref={moreRef} className="mt-4 flex min-h-12 flex-col items-center justify-center gap-3">
            {moreError && <Notice tone="danger">{moreError}</Notice>}
            {album.hasMore ? (
              moreBusy ? (
                <p className="font-mono text-xs leading-4 text-muted">Loading more photos</p>
              ) : (
                <Button variant="outline" size="sm" className={THREAD_ACTION_CLASS} onClick={() => void loadMore(true)}>
                  Load more photos
                </Button>
              )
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
            if (gone?.preview) URL.revokeObjectURL(gone.preview);
            const rest = picked.filter((p) => p.key !== key);
            if (rest.length === 0) pendingFocus.current = { element: addButtonRef.current ?? document.body };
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
          hasNext={position + 1 < photos.length || album.hasMore}
          onPrevious={() => showAt(position - 1)}
          onNext={() => void next()}
          onClose={closeViewer}
          menuFor={photoMenu}
          onDownload={download}
          onUnhide={isHost ? (photo) => void unhide(photo) : undefined}
          hiddenNote={viewerPhoto ? (sheltuhHidden.has(viewerPhoto.photoId) ? "Sheltüh hid it." : hidHere.has(viewerPhoto.photoId) ? "You hid it." : undefined) : undefined}
          timeZone={timeZone}
          announcements={{ status: announcement, alert }}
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

function albumFrom(page: EventAlbumPage, summary: EventAlbumSummary): Album {
  return {
    photos: [...page.items].sort(newestFirst),
    summary,
    hasMore: page.hasMore,
    nextAfter: page.nextAfter ?? page.items[0]?.seq,
    serverTime: page.serverTime,
  };
}
