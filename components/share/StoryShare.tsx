"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import StoryArt, { type StoryArtText } from "@/components/share/StoryArt";
import { usePageOrigin } from "@/components/tickets/TicketCalendarCard";
import { countShare } from "@/components/share/count-share";
import { buttonClass } from "@/components/ui/Button";
import { CloseIcon } from "@/components/ui/Sheet";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { publicEventUrl } from "@/lib/event-url";
import { qrcodegen } from "@/lib/qr/qrcodegen";
import { ticketQrSvgPath } from "@/lib/ticket-qr";
import {
  STORY_CARD_FALLBACK_TITLE,
  STORY_CARD_TEMPLATE_LABELS,
  storyCardFileName,
  storyCardPath,
  storyCardTemplatesFor,
  storyCardText,
  type StoryCardEventFields,
  type StoryCardTemplate,
} from "@/lib/story-card";
import type { CustomerOrder } from "@/lib/api/types";
import type { SheltuhEvent } from "@/lib/types";

/**
 * "Share to your story" (Latte's Instagram share, Figma 805:8937): the story card in one of its templates
 * (components/share/StoryArt.tsx), as a share screen on phones (805:8938, "Share") and a dialog from 768 (805:11132).
 *
 * - The preview is the template itself, live; Save / Download image saves the server's JPEG of the template chosen
 *   (GET /events/{slug}/story-card?format=story&template=…), which is the same drawing at 1080 × 1920 without the
 *   Link sticker guide.
 * - Share to Instagram (phones) hands that JPEG to the phone's share sheet (Web Share with a file), where Instagram
 *   is one of the choices, after copying the event's link for the Link sticker (the tip under it says so). Where
 *   the browser can't share a file, the image is saved instead and the screen says so. Where it can, a line under the
 *   button says what to pick there (ShareMenuHint).
 * - Copy event link copies the event's public page.
 * - From 768, "Open on your phone": a QR code for this share screen on the event's page (/events/{slug}/share), for
 *   posting from the phone.
 */

export interface StoryShareEvent {
  slug: string;
  /** The event's id, when known (its public page loaded): what the share count is keyed on. Without it, shares aren't counted. */
  eventId?: string;
  text: StoryArtText;
  /** The event's photo URL, or null: only the Statement template is offered. */
  photo: string | null;
  /** object-position for the photo (the event's focus point). */
  photoPosition?: string;
}

/** What the share needs from the event's public page: the card's words (storyCardText, as the server draws them), its photo and focus. */
export function storyShareEvent(
  event: StoryCardEventFields & Pick<SheltuhEvent, "slug"> & Partial<Pick<SheltuhEvent, "id" | "imageUrl" | "imageFocus">>,
): StoryShareEvent {
  const text = storyCardText(event);
  return {
    slug: event.slug,
    ...(event.id ? { eventId: event.id } : {}),
    text: { title: text.title || STORY_CARD_FALLBACK_TITLE, kicker: text.kicker ?? "", date: text.date, venue: text.venue ?? "" },
    photo: event.imageUrl ?? null,
    photoPosition: event.imageFocus ? `${event.imageFocus.x}% ${event.imageFocus.y}%` : undefined,
  };
}

/**
 * What an order's buyer can share (the ticket page's box and the prompt straight after buying): its event's card, from
 * the event's public page (`listedEvent`) once loaded, else the order's own event details. Never anything of the order
 * itself. Null when there's nothing to share: an event no longer listed, or one that has ended (`now`: null until the
 * browser's clock is known).
 */
export function orderShareEvent(order: CustomerOrder, listedEvent: SheltuhEvent | null, now: number | null): StoryShareEvent | null {
  const { eventSlug, eventStartsAt } = order;
  if (order.status !== "paid" || order.eventListed === false || !eventSlug || !eventStartsAt || now === null) return null;
  if (!(Date.parse(order.eventEndsAt ?? eventStartsAt) > now)) return null;
  return storyShareEvent(
    listedEvent ?? {
      slug: eventSlug,
      title: order.eventTitle,
      startsAt: eventStartsAt,
      endsAt: order.eventEndsAt,
      timeZone: order.eventTimeZone,
      state: order.eventState ?? "VIC",
      venueName: order.venueName ?? "",
      suburb: order.suburb ?? "",
    },
  );
}

const SITE_FONTS = { sans: "var(--face-sans)", mono: "var(--face-mono)" } as const;

/** A template drawn at 1× and scaled to `width` (its height follows, 9:16). */
export function StoryPreview({ event, template, width, stickerZone = true }: { event: StoryShareEvent; template: StoryCardTemplate; width: number; stickerZone?: boolean }) {
  const scale = width / 360;
  return (
    <div aria-hidden="true" data-story-preview={template} className="relative shrink-0 overflow-hidden" style={{ width, height: (width * 16) / 9 }}>
      <div style={{ position: "absolute", top: 0, left: 0, transform: `scale(${scale})`, transformOrigin: "0 0" }}>
        <StoryArt template={template} text={event.text} photo={event.photo} photoPosition={event.photoPosition} scale={1} stickerZone={stickerZone} fonts={SITE_FONTS} />
      </div>
    </div>
  );
}

/** "Choose a template": the templates as thumbnails, a radio group; the chosen one has the orange 3px edge. */
function TemplatePicker({
  event,
  value,
  onChange,
  thumbWidth,
  className = "",
}: {
  event: StoryShareEvent;
  value: StoryCardTemplate;
  onChange: (template: StoryCardTemplate) => void;
  thumbWidth: number;
  className?: string;
}) {
  const id = useId();
  const templates = storyCardTemplatesFor(event.photo !== null);
  return (
    <fieldset className={`flex flex-col gap-2 ${className}`.trim()}>
      <legend id={`${id}-legend`} className="mb-2 w-full text-center text-sm leading-[1.3] font-medium text-foreground">
        Choose a template
      </legend>
      <div className="flex flex-wrap justify-center gap-4">
        {templates.map((template) => {
          const chosen = template === value;
          return (
            <label key={template} className="group flex cursor-pointer flex-col items-center gap-2 max-[359px]:max-w-24">
              <input
                type="radio"
                name={`${id}-template`}
                value={template}
                checked={chosen}
                onChange={() => onChange(template)}
                className="peer sr-only"
              />
              {/* The frame's "Template (selected)": the thumbnail at its own size, an orange 3px bar along its foot. */}
              <span className="relative block overflow-hidden rounded-lg peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-foreground">
                <StoryPreview event={event} template={template} width={thumbWidth} />
                <span
                  aria-hidden="true"
                  className={`absolute inset-x-0 bottom-0 h-0.75 ${chosen ? "bg-signal" : "bg-transparent group-hover:bg-surface-border"}`}
                />
              </span>
              <span className={`text-center text-sm leading-[1.3] ${chosen ? "font-medium text-foreground" : "text-muted"}`}>
                {STORY_CARD_TEMPLATE_LABELS[template]}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** A story card made ready to share: the file once it's here, and its download while it's on the way. */
interface PreparedCard {
  image: string;
  file: File | null;
  loading: Promise<File> | null;
}

/** Downloads the card (the server's JPEG) as a file for the share sheet. */
async function fetchCard(image: string, fileName: string): Promise<File> {
  const response = await fetch(image);
  if (!response.ok) throw new Error(String(response.status));
  return new File([await response.blob()], fileName, { type: "image/jpeg" });
}

/** Whether this browser's share menu takes the file. */
function canShareFile(file: File): boolean {
  return typeof navigator.canShare === "function" && navigator.canShare({ files: [file] });
}
/** The same, known before the card is here: browsers go by a file's type and name, not what's in it. */
const sharesCards = () => canShareFile(new File(["jpeg"], "story.jpg", { type: "image/jpeg" }));
const neverChanges = () => () => {};

/**
 * The share's working parts: the chosen template, the link, and what the buttons do. `prepare`: download the chosen
 * card now, so the tap opens the share sheet at once (iOS Safari only opens it while the tap still counts, which a
 * slow download outlives).
 *
 * Each share that happens is counted (countShare): the card through the share sheet (`instagram_story`), the card saved
 * or downloaded (`story_download`, the Download link's own click: `downloaded`), the link copied (`copy_link`; not the
 * quiet copy for the Link sticker, part of the story share). A share sheet closed, or a copy or download that failed,
 * isn't.
 */
export function useStoryShare(event: StoryShareEvent, { prepare = false }: { prepare?: boolean } = {}) {
  const offered = storyCardTemplatesFor(event.photo !== null);
  // Null until one is picked: the first offered, which changes if the event's photo arrives after the share opened.
  const [picked, setTemplate] = useState<StoryCardTemplate | null>(null);
  const chosen = picked && offered.includes(picked) ? picked : offered[0];
  const origin = usePageOrigin();
  const link = origin ? publicEventUrl(event.slug, origin) : null;
  const image = storyCardPath(event.slug, "story", chosen);
  const fileName = storyCardFileName(event.slug, "story", chosen);
  const [status, setStatus] = useState("");
  // It said it could share the card, then wouldn't: from then on the tap saves the image.
  const [refused, setRefused] = useState(false);
  const opensShareMenu = useSyncExternalStore(neverChanges, sharesCards, () => false) && !refused;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  /** Says something politely (emptied first, so the same words are said again). */
  function say(words: string) {
    clearTimeout(timer.current);
    setStatus("");
    timer.current = setTimeout(() => setStatus(words), 100);
  }

  async function copyLink(quiet = false): Promise<boolean> {
    if (!link) return false;
    try {
      await navigator.clipboard.writeText(link);
      if (!quiet) {
        say("Event link copied");
        countShare(event, "copy_link");
      }
      return true;
    } catch {
      if (!quiet) say(`Couldn’t copy. The link is ${link}`);
      return false;
    }
  }

  function save() {
    const a = document.createElement("a");
    a.href = image;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    countShare(event, "story_download");
  }

  /** The Download image link was used (it downloads by itself). */
  function downloaded() {
    countShare(event, "story_download");
  }

  const card = useRef<PreparedCard | null>(null);
  const sharing = useRef(false);

  /** The chosen card's file: the one in hand or on its way, else downloaded now (a failed one is asked for again). */
  function loadCard(): PreparedCard {
    const had = card.current;
    if (had?.image === image && (had.file || had.loading)) return had;
    const next: PreparedCard = { image, file: null, loading: null };
    next.loading = fetchCard(image, fileName).then(
      (file) => {
        next.file = file;
        return file;
      },
      (err: unknown) => {
        next.loading = null;
        throw err;
      },
    );
    card.current = next;
    return next;
  }

  const prepareCard = useEffectEvent(() => {
    // A failure is left for the tap, which tries again and says so.
    loadCard().loading?.catch(() => {});
  });
  useEffect(() => {
    if (prepare) prepareCard();
  }, [prepare, image]);

  async function shareToInstagram() {
    // The share sheet is already on its way.
    if (sharing.current) return;
    sharing.current = true;
    // Not waited for before sharing: with the card in hand, the share sheet opens within the tap itself.
    const copying = copyLink(true);
    const { file: ready, loading } = loadCard();
    // A slow download: say so, or the button looks dead.
    if (!ready) say("Getting your image ready…");
    try {
      const file = ready ?? (await (loading ?? fetchCard(image, fileName)));
      if (canShareFile(file)) {
        await navigator.share({ files: [file] });
        countShare(event, "instagram_story");
        say((await copying) ? "Event link copied for the Link sticker" : "Couldn’t copy the event link. Tap Copy event link to try again.");
        return;
      }
      save();
      say((await copying) ? "Image saved and event link copied. Post it from Instagram." : "Image saved. Post it from Instagram.");
    } catch (err) {
      const name = err instanceof DOMException ? err.name : "";
      // Closing the share sheet isn't a failure.
      if (name === "AbortError") return say("");
      if (name === "NotAllowedError") {
        // The download outlived the tap: the card is here now, so the next tap opens the share sheet. If it was here
        // all along, this browser won't share it: save it instead.
        if (!ready) return say("Your image is ready. Tap again to share it.");
        setRefused(true);
        save();
        return say("Image saved. Post it from Instagram.");
      }
      say("Couldn’t make the image. Try again.");
    } finally {
      sharing.current = false;
    }
  }

  return { template: chosen, setTemplate, image, fileName, status, copyLink, save, downloaded, shareToInstagram, opensShareMenu };
}

/**
 * Under the button that opens the phone's share menu with the card, and only there (useStoryShare's opensShareMenu):
 * a website can't open Instagram with a picture, so it says what to pick. The button's description (`id`).
 */
export function ShareMenuHint({ id }: { id: string }) {
  return (
    <p id={id} className="body-s text-center text-muted">
      Choose Instagram, then Story.
    </p>
  );
}

export function Status({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="body-s text-center break-all text-muted empty:hidden">
      {children}
    </p>
  );
}

/**
 * The phone share screen (805:8938): ✕, "Share", the preview (216 × 384), Choose a template (79.2 × 140.8 thumbnails),
 * Share to Instagram and what to pick in the share menu, Save image beside Copy event link, and the tip. `onClose` is the ✕.
 */
export function StoryShareScreen({ event, onClose, titleId }: { event: StoryShareEvent; onClose: () => void; titleId: string }) {
  const share = useStoryShare(event);
  const hintId = useId();
  return (
    <div data-story-share="screen" className="flex min-h-full flex-col gap-6 bg-card p-4 text-foreground">
      <div className="flex items-center justify-between">
        <button type="button" onClick={onClose} aria-label="Close" className="-m-2.5 inline-flex size-11 items-center justify-center rounded-control hover:bg-surface">
          <CloseIcon className="size-6" />
        </button>
        <h2 id={titleId} className="text-lg leading-[1.3] font-bold">
          Share
        </h2>
        <span aria-hidden="true" className="size-6" />
      </div>
      <div className="flex justify-center">
        <StoryPreview event={event} template={share.template} width={216} />
      </div>
      <TemplatePicker event={event} value={share.template} onChange={share.setTemplate} thumbWidth={79.2} />
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <button
            type="button"
            aria-describedby={share.opensShareMenu ? hintId : undefined}
            onClick={() => void share.shareToInstagram()}
            className={buttonClass("signal", "md", "w-full")}
          >
            Share to Instagram
          </button>
          {share.opensShareMenu && <ShareMenuHint id={hintId} />}
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={share.save} className={buttonClass("outline", "md", "min-w-0 flex-1 px-2")}>
            Save image
          </button>
          <button type="button" onClick={() => void share.copyLink()} className={buttonClass("outline", "md", "min-w-0 flex-1 px-2")}>
            Copy event link
          </button>
        </div>
      </div>
      <Status>{share.status}</Status>
      <p className="body-s text-center text-muted">
        Tip: add a Link sticker in Instagram and paste — we copy the event link for you. Tap the sticker once to switch it to black.
      </p>
    </div>
  );
}

/** A QR for a URL (the share screen on the phone): plain black modules on white, its quiet zone round it. */
export function LinkQr({ url, label }: { url: string; label: string }) {
  const qr = qrcodegen.QrCode.encodeText(url, qrcodegen.QrCode.Ecc.MEDIUM);
  const matrix = Array.from({ length: qr.size }, (_, y) => Array.from({ length: qr.size }, (_, x) => qr.getModule(x, y)));
  const { d, size } = ticketQrSvgPath(matrix);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} className="size-18 shrink-0 rounded-sm" style={{ forcedColorAdjust: "none", colorScheme: "only light" }} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#ffffff" />
      <path d={d} fill="#000000" />
    </svg>
  );
}

/** The dialog's content from 768 (805:11132). `title`: the ticket page's dialog is named as the box that opens it. */
export function StoryShareDesktop({
  event,
  onClose,
  titleId,
  title = "Tell people you’re going",
}: {
  event: StoryShareEvent;
  onClose: () => void;
  titleId: string;
  title?: string;
}) {
  const share = useStoryShare(event);
  const origin = usePageOrigin();
  return (
    <div data-story-share="dialog" className="flex gap-8 p-8 text-foreground">
      <StoryPreview event={event} template={share.template} width={270} />
      <div className="flex w-80 min-w-0 flex-col gap-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-2xl leading-[1.3] font-bold tracking-tight">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mt-1.5 -mr-2.5 inline-flex size-11 shrink-0 items-center justify-center rounded-control hover:bg-surface">
            <CloseIcon className="size-6" />
          </button>
        </div>
        <p className="body-s text-muted">Instagram stories are posted from your phone. Download the card here, or scan to open it on your phone.</p>
        <TemplatePicker event={event} value={share.template} onChange={share.setTemplate} thumbWidth={72} />
        <div className="flex flex-col gap-6">
          <a href={share.image} download={share.fileName} onClick={share.downloaded} className={buttonClass("signal", "md", "w-full")}>
            Download image
          </a>
          <button type="button" onClick={() => void share.copyLink()} className={buttonClass("outline", "md", "w-full")}>
            Copy event link
          </button>
        </div>
        <Status>{share.status}</Status>
        {origin && (
          <div className="flex items-center gap-4 rounded-xl border border-surface-border p-4">
            <LinkQr url={`${origin}/events/${encodeURIComponent(event.slug)}/share`} label="QR code to open this on your phone" />
            <div className="flex min-w-0 flex-col gap-2">
              <p className="text-sm leading-[1.3] font-medium">Open on your phone</p>
              <p className="body-s text-muted">Scan to share straight to your story.</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Tailwind's `md` (768px) and up: the dialog; below it, the phone screen. */
const DIALOG_QUERY = "(min-width: 48rem)";
function subscribeWide(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(DIALOG_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
/** Without matchMedia (jsdom), the dialog. */
const wideSnapshot = () => typeof window.matchMedia !== "function" || window.matchMedia(DIALOG_QUERY).matches;

/**
 * The share as a modal: the phone screen, full screen, below 768; the 686-wide dialog from 768. A native <dialog>
 * (focus kept inside, Escape and the scrim close it, focus goes back to what opened it).
 */
export default function StoryShareDialog({ open, onClose, event }: { open: boolean; onClose: () => void; event: StoryShareEvent }) {
  const { ref, scrimProps, close } = useModalDialog(open);
  const titleId = useId();
  // One of the two at a time, so the dialog's name and its controls exist once.
  const wide = useSyncExternalStore(subscribeWide, wideSnapshot, () => true);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      {...scrimProps}
      className="max-h-dvh overflow-y-auto bg-card p-0 text-foreground backdrop:bg-ink/60 max-md:m-0 max-md:h-dvh max-md:w-full max-md:max-w-none md:m-auto md:w-171.5 md:rounded-sheet"
    >
      {open &&
        (wide ? (
          <StoryShareDesktop event={event} onClose={close} titleId={titleId} title="Share to your story" />
        ) : (
          <StoryShareScreen event={event} onClose={close} titleId={titleId} />
        ))}
    </dialog>
  );
}
