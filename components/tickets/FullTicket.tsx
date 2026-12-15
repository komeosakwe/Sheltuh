import { Fragment, type CSSProperties, type ReactNode } from "react";
import BrandSvg from "@/components/brand/BrandSvg";
import { DOTS_MARK } from "@/components/brand/marks";
import SeatLine from "@/components/seating/SeatLine";
import TicketQr, { PLAIN_SIZES } from "@/components/tickets/TicketQr";
import type { TicketGroup, TicketSeat } from "@/lib/api/types";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { titleFace, type TitleFace } from "@/lib/display-title";
import { eventZone, formatMessageTime } from "@/lib/format";
import { firstName } from "@/lib/person-name";
import { TICKET_CODE_PATTERN } from "@/lib/ticket-code";
import { ticketNameWithGroup } from "@/lib/ticket-groups";

/**
 * Where the ticket is shown, which sets its QR's size:
 * - `page`: the ticket pages (Latte's 1201 frames: 360 to 558 wide in the desktop column, the full width on phones),
 *   the QR at 150 (the frame's 160, on whole-pixel modules).
 * - `screen`: the full-screen ticket on phones, large for scanning (the QR at 225 / 250, a short photo strip).
 */
export type FullTicketSize = "page" | "screen";

/**
 * Which ticket this is (Latte's "UI / Ticket · 1201" sheet): `active`, one its holder can use (the QR and backup
 * code); `locked`, one on offer to the viewer that they haven't accepted; `waiting`, one its holder has sent and is
 * waiting on; `sent`, one its holder sent and that was accepted (theirs no more).
 */
export type FullTicketState = "active" | "locked" | "waiting" | "sent";

interface FullTicketBase {
  size?: FullTicketSize;
  eventTitle: string;
  /** The event's image, filling its square box (an `<EventArt>` or an `<img>`). Left out, the ticket has no image. */
  image?: ReactNode;
  /** DATE and TIME, already formatted in the event's zone: "Sat 14 Nov", "5–9 pm" (lib/ticket-times.ts). */
  date?: string;
  time?: string;
  /** The last entry time, already formatted like `time` ("8 pm", lib/ticket-times.ts ticketLastEntry): "Last entry 8 pm" after it. */
  lastEntry?: string;
  /** The event's own line for the ticket, under its title ("Be here. Be now. Phones stay in the pouch."). */
  ticketNote?: string;
  /** Where: the venue and its full address ("Interconnect Studio, 16 Catherine St, Coburg North VIC"). */
  address?: string;
  /** The ticket holder's name, when there is one. */
  holderName?: string;
  typeName: string;
  /** A group ticket's person: "Group of 4 (2 of 4)". */
  group?: TicketGroup;
  /** Its seat, for a reserved-seating event. */
  seat?: TicketSeat;
  /** The event is no longer listed: say so, with the support address, instead of its image, date and address. */
  eventUnlisted?: boolean;
  /** When the ticket was checked in at the door (ISO), or null / unset if it hasn't been. */
  checkedInAt?: string | null;
  /** The event's zone, for the check-in time (the door's clock); absent means Melbourne. */
  timeZone?: string;
  /**
   * The title's heading level where the ticket sits, or null for no heading: the ticket pages, where the ticket
   * comes before the page's h1, which names the same event.
   */
  headingLevel?: 2 | 3 | null;
  className?: string;
}

/** A ticket its holder can use: the QR and backup code. */
interface ActiveTicketProps extends FullTicketBase {
  state?: "active";
  /** The ticket's code: the QR carries it, and it's printed beside the holder as the backup code. */
  code: string;
  /** Its place in the order ("1 of 2"), shown after the ticket type when the order has more than one. */
  ticketNumber?: number;
  ticketCount?: number;
}

/** A ticket on offer that the viewer hasn't accepted (the Accept page): a placeholder where the QR goes. No code is given to it. */
interface LockedTicketProps extends FullTicketBase {
  state: "locked";
}

/** A ticket its holder has sent and is waiting on: the black banner, and its QR paused (not shown). */
interface WaitingTicketProps extends FullTicketBase {
  state: "waiting";
  /** Who it was sent to (the name the sender typed), or "" when this visitor isn't told: "Waiting for them to accept". */
  toName: string;
  /** The banner's second line: "Back to you Sat 21 Nov". */
  detail?: string;
}

/** A ticket its holder sent and that was accepted: the banner says so, the photo is washed out, there's no QR. */
interface SentTicketProps extends FullTicketBase {
  state: "sent";
  toName: string;
  /** The banner's second line: "Sam accepted on 3 Dec. This ticket is now theirs." */
  detail?: string;
}

export type FullTicketProps = ActiveTicketProps | LockedTicketProps | WaitingTicketProps | SentTicketProps;

/**
 * A QR-like pattern that encodes nothing (three finder squares and a fixed scatter of modules), for a ticket
 * that isn't the viewer's to use. Drawn faint, so it reads as "a QR goes here", never as one to scan.
 */
const LOCKED_SIDE = 25;
/** Inside a finder square or the blank row and column round it. */
const inFinder = (x: number, y: number) => (x < 8 && y < 8) || (x > LOCKED_SIDE - 9 && y < 8) || (x < 8 && y > LOCKED_SIDE - 9);
/** A fixed scatter (MurmurHash3's finaliser of the cell's index): the same placeholder every time. */
function scatter(n: number): number {
  let h = Math.imul(n + 1, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const LOCKED_MODULES: readonly (readonly [number, number])[] = Array.from({ length: LOCKED_SIDE * LOCKED_SIDE }, (_, i) => [i % LOCKED_SIDE, Math.floor(i / LOCKED_SIDE)] as const).filter(
  ([x, y]) => !inFinder(x, y) && (scatter(y * LOCKED_SIDE + x) & 1) === 1,
);

/** A padlock, drawn in currentColor (the lock tile's). */
function LockGlyph() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 fill-none stroke-current" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

/** The placeholder where the QR goes (faint), with the white lock tile over it unless `lock` is false (a sent ticket). */
function QrPlaceholder({ size, lock }: { size: FullTicketSize; lock: boolean }) {
  const finder = (x: number, y: number) => (
    <g key={`${x},${y}`}>
      <path d={`M${x} ${y}h7v7h-7z M${x + 1} ${y + 1}v5h5v-5z`} fillRule="evenodd" />
      <rect x={x + 2} y={y + 2} width={3} height={3} />
    </g>
  );
  return (
    <div className={`relative ${PLAIN_SIZES[size]} shrink-0`}>
      <svg aria-hidden="true" data-qr-locked="" viewBox="0 0 25 25" shapeRendering="crispEdges" className="block size-full fill-ink opacity-15">
        {finder(0, 0)}
        {finder(18, 0)}
        {finder(0, 18)}
        {LOCKED_MODULES.map(([x, y]) => (
          <rect key={`${x},${y}`} x={x} y={y} width={1} height={1} />
        ))}
      </svg>
      {lock && (
        <span data-qr-lock="" className="absolute inset-0 m-auto flex size-10 items-center justify-center rounded-control border border-ink bg-paper text-ink">
          <LockGlyph />
        </span>
      )}
    </div>
  );
}

/**
 * The perforation: a row of 4px square dots across the content, with a 14 x 28 V-notch cut out of each edge of the
 * paper (in the colour behind the ticket).
 */
function Perforation() {
  return (
    <div aria-hidden="true" data-ticket-perforation="" className="relative -mx-4 h-1 @md:-mx-6">
      <svg viewBox="0 0 14 28" className="absolute -top-3 left-0 h-7 w-3.5 fill-ticket-cut">
        <polygon points="0,0 14,14 0,28" />
      </svg>
      <svg viewBox="0 0 14 28" className="absolute -top-3 right-0 h-7 w-3.5 fill-ticket-cut">
        <polygon points="14,0 0,14 14,28" />
      </svg>
      <div className="absolute inset-x-4 top-0 h-1 @md:inset-x-6">
        <svg className="block size-full stroke-ink">
          <line x1="0" y1="2" x2="100%" y2="2" strokeWidth={4} strokeDasharray="4 6" />
        </svg>
      </div>
    </div>
  );
}

/** The ticket title's full size in px (`ticket-title`, app/globals.css: 3.25rem). */
const TITLE_PX = 52;
/** A character's share of an em in the fit formula (`ticket-title`): 0.66 for Bootzy at +4% tracking. */
const TITLE_CHAR_EM = 0.66;
/**
 * The narrowest box the title sits in below 1024px, in px: the full-screen ticket on a 320px phone (TicketFullScreen's
 * px-6 slides, 272 wide) less the paper's 16px sides.
 */
const TITLE_MIN_BOX_PX = 240;
/**
 * The narrowest box the title sits in from 1024px, in px: the ticket pages' 360px column (ticketColumnClass, lg:w-90)
 * less the paper's 16px sides.
 */
const TITLE_DESKTOP_MIN_BOX_PX = 328;

/** The title's size in px in a box `boxPx` wide (the `ticket-title` formula). */
function titlePx(scale: number, longestWord: number, boxPx: number): number {
  return Math.min(TITLE_PX * scale, boxPx / (longestWord * TITLE_CHAR_EM));
}

/**
 * The closing title's size: Bootzy 52 for a short title (the 1201 page frames'), a step down as it gets longer, and
 * never wider than the ticket for its longest word (the `ticket-title` utility, app/globals.css). Its face, below and
 * from 1024px: Bootzy only while it's 7 words or fewer, has no digits and stays at or above the floor (28px below
 * 1024px, 40px from it) in that width's narrowest ticket; otherwise Instrument Sans Bold at the same size
 * (lib/display-title.ts, brand-supplement.md §1.2). `data-face` sets the face below 1024px, `data-face-desktop` from it.
 */
function titleFit(title: string): { style: CSSProperties; face: TitleFace; faceDesktop: TitleFace } {
  const longestWord = Math.max(
    title.split(/\s+/).reduce((n, word) => Math.max(n, word.length), 0),
    4,
  );
  const scale = title.length <= 14 ? 1 : title.length <= 28 ? 0.78 : title.length <= 48 ? 0.61 : 0.5;
  return {
    style: { "--title-scale": String(scale), "--title-word": String(longestWord) } as CSSProperties,
    face: titleFace(title, { phone: titlePx(scale, longestWord, TITLE_MIN_BOX_PX) }),
    faceDesktop: titleFace(title, { desktop: titlePx(scale, longestWord, TITLE_DESKTOP_MIN_BOX_PX) }),
  };
}

const monoLine = "font-mono text-xs leading-4";

/** The black banner a sent ticket carries inside its top: what happened, in orange, and the detail in white Mono. */
/** A line's parts, the empty ones left out. */
function segments(...parts: (string | null | undefined | false)[]): string[] {
  return parts.filter((part): part is string => Boolean(part));
}

/**
 * A line of parts joined by " · " ("Sat 6 Mar · 8–11:30 pm · Last entry 10 pm") that wraps only between parts, so
 * no part is split ("pm" alone on a line). Each part is an inline block: whole on one line when it fits there, and
 * wrapping inside itself only when it's longer than the whole line (a long holder or ticket name), so it never
 * overflows the ticket as `nowrap` would. The dot ends its part's block (unbreakable from it, so a line never starts
 * with one) and is aria-hidden: screen readers get the parts with spaces between.
 */
function Segments({ parts }: { parts: readonly string[] }) {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span data-ticket-part="" className="inline-block max-w-full">
        {part}
        {i < parts.length - 1 && (
          <span aria-hidden="true" className="whitespace-nowrap">
            {" ·"}
          </span>
        )}
      </span>
    </Fragment>
  ));
}

function Banner({ title, detail }: { title: string; detail?: string }) {
  return (
    <div data-ticket-banner="" className="flex flex-col gap-1 rounded-control bg-ink px-4 py-3">
      {/* Orange on the banner's black (6.2:1), as on the header's: not on the cream. */}
      <p className="body-s break-words text-signal">{title}</p>
      {detail && <p className={`${monoLine} break-words text-paper`}>{detail}</p>}
    </div>
  );
}

/**
 * One full ticket, as Latte's "UI / Ticket · 1201" draws it: cream paper (radius 16 at the top, 8 at the toothed
 * foot; 16 in on phones, 24 from 448px wide) with the orange two-dot mark at its top edge, right over the event's
 * square photo; the date and time and the full address (IBM Plex Mono 14); a dotted perforation with a V-notch cut
 * into each side; the QR (no centre ü, no white border: the paper is its quiet zone); one centred Mono 12 line with
 * the holder and ticket type and, in orange, the backup code; a dashed rule; the event's title in Bootzy (Instrument
 * Sans Bold when it breaks Bootzy's rules: titleFit), orange, centred; "Find your place, find your people." on the right; and a row of 16 x 8 teeth cut out of the foot. The
 * notches and teeth are cut-outs: drawn in the colour of whatever the ticket sits on (`--ticket-cut`,
 * app/globals.css), white or black.
 *
 * The paper is the same in both themes (a ticket is an object, not a surface: `data-surface="paper"` pins the
 * Light tokens), and the QR is always black on white (TicketQr).
 *
 * States: `waiting` and `sent` put a black banner inside the top, above the mark ("Waiting for Sam to accept",
 * "Sent to Sam"), and show a faint placeholder for the QR (with a lock while waiting; without one once sent, over a
 * washed-out photo); `locked` (the Accept page) shows the placeholder with its lock. None of them has a code.
 *
 * A checked-in ticket says so in words on an orange stamp over the QR, with the time on the door's clock; the QR
 * is dimmed behind it. A code that isn't a real ticket code gets no QR: the code alone, as the "Entry code".
 *
 * The frame's line under the title ("Be here. Be now. Phones stay in the pouch.") is the event's own words
 * (`ticketNote`): Body S in ink, left-aligned, between the title and the tagline. Its "Last entry" time
 * (`lastEntry`) ends the date line. Like the image, date and address, neither is shown once the event is unlisted.
 */
export default function FullTicket(props: FullTicketProps) {
  const {
    size = "page",
    eventTitle,
    image,
    date,
    time,
    lastEntry,
    ticketNote,
    address,
    holderName,
    typeName,
    group,
    seat,
    eventUnlisted = false,
    checkedInAt,
    timeZone,
    headingLevel = 2,
    className = "",
  } = props;
  const state: FullTicketState = props.state ?? "active";
  const code = props.state === undefined || props.state === "active" ? props.code : "";
  const numbered =
    (props.state === undefined || props.state === "active") && props.ticketNumber !== undefined && props.ticketCount !== undefined && props.ticketCount > 1
      ? `${props.ticketNumber} of ${props.ticketCount}`
      : null;
  const active = state === "active";
  const hasQr = active && TICKET_CODE_PATTERN.test(code);
  const checkedIn = active && Boolean(checkedInAt);
  const Heading = `h${headingLevel ?? 2}` as const;
  const showEvent = !eventUnlisted;
  const when = segments(date, time, lastEntry && `Last entry ${lastEntry}`);
  const to = props.state === "waiting" || props.state === "sent" ? firstName(props.toName) : "";
  const who = segments(holderName, ticketNameWithGroup(typeName, group), numbered);
  const banner = props.state === "waiting" || props.state === "sent";
  const title = titleFit(eventTitle);

  return (
    <article data-ticket={state} data-ticket-size={size} className={`@container w-full print:break-inside-avoid ${className}`.trim()}>
      <div
        data-surface="paper"
        data-ticket-paper=""
        className={`relative flex flex-col rounded-t-card rounded-b-control px-4 pb-10 text-ink @md:px-6 ${banner ? "pt-6" : ""}`.trim()}
      >
        {props.state === "waiting" && <Banner title={`Waiting for ${to || "them"} to accept`} detail={props.detail} />}
        {props.state === "sent" && <Banner title={to ? `Sent to ${to}` : "Sent"} detail={props.detail} />}
        {/* The ü's dots: the orange two-dot mark, centred at the paper's top edge (under the banner, if there is one). */}
        <BrandSvg mark={DOTS_MARK} data-ticket-mark="" className={`mx-auto h-6 w-20 shrink-0 text-signal ${banner ? "mt-2" : ""}`.trim()} />
        <div className="flex flex-col gap-4">
          {showEvent && image && (
            <div
              data-ticket-photo=""
              className={`overflow-hidden rounded-card bg-surface *:size-full ${size === "screen" ? "h-21" : "aspect-square"} ${state === "sent" ? "opacity-50" : ""}`.trim()}
            >
              {image}
            </div>
          )}
          {showEvent && (when.length > 0 || address) && (
            <div className="flex flex-col gap-1.5 font-mono text-sm leading-5 break-words">
              {when.length > 0 && (
                <p data-ticket-when="">
                  <Segments parts={when} />
                </p>
              )}
              {address && <p>{address}</p>}
            </div>
          )}
          {eventUnlisted && (
            <p className="mt-4 text-sm leading-5 break-words">
              This event is no longer listed. Contact{" "}
              <a href={`mailto:${SUPPORT_EMAIL}`} className="font-semibold underline underline-offset-2">
                {SUPPORT_EMAIL}
              </a>{" "}
              if you have questions.
            </p>
          )}
          <Perforation />
          <div className="relative flex flex-col items-center gap-2">
            {hasQr ? (
              <div className={checkedIn ? "opacity-15" : undefined}>
                <TicketQr code={code} size={size} mark={false} />
              </div>
            ) : active ? null : (
              <QrPlaceholder size={size} lock={state !== "sent"} />
            )}
            {checkedIn && checkedInAt && (
              <div
                data-ticket-stamp=""
                className={`flex w-fit flex-col items-center rounded-control bg-signal px-6 py-4 text-center text-ink ${hasQr ? "absolute inset-x-0 top-1/2 mx-auto -translate-y-1/2" : ""}`.trim()}
              >
                <p className="text-xl leading-7 font-semibold">
                  <span aria-hidden="true">✓ </span>Checked in
                </p>
                <p className="text-sm leading-5 font-semibold">{formatMessageTime(checkedInAt, new Date(), eventZone(timeZone))} · Enjoy the night</p>
              </div>
            )}
            <div className={`flex flex-wrap justify-center gap-x-4 text-center ${monoLine}`}>
              {who.length > 0 && (
                <p data-ticket-who="" className="min-w-0 break-words">
                  <Segments parts={who} />
                </p>
              )}
              {active && (
                <p>
                  <span className="text-signal-text">{hasQr ? "Backup code" : "Entry code"}</span> <span className="break-all select-all">{code}</span>
                </p>
              )}
              {state === "locked" && <p>Accept to get your QR</p>}
              {state === "waiting" && <p>QR paused</p>}
              {state === "sent" && <p>{to ? `Now ${to}’s ticket` : "Now theirs"}</p>}
            </div>
            {seat && (
              <p className={`text-center ${monoLine}`}>
                <SeatLine seat={seat} />
              </p>
            )}
          </div>
          <div className="@container flex flex-col gap-4 border-t border-dashed border-ink pt-6">
            <Heading
              role={headingLevel === null ? "none" : undefined}
              data-face={title.face}
              data-face-desktop={title.faceDesktop}
              className="ticket-title text-center text-signal"
              style={title.style}
            >
              {eventTitle}
            </Heading>
            {showEvent && ticketNote && (
              <p data-ticket-note="" className="body-s text-left break-words text-ink">
                {ticketNote}
              </p>
            )}
            <p className={`${monoLine} text-right text-signal-text`}>Find your place, find your people.</p>
          </div>
        </div>
        <div aria-hidden="true" className="ticket-teeth absolute inset-x-0 bottom-0 h-2" />
      </div>
    </article>
  );
}
