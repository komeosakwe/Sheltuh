import Link from "next/link";
import type { ReactNode } from "react";
import EventArt from "@/components/EventArt";
import { CalendarIcon, PinIcon } from "@/components/dashboard/ui/icons";
import { calculateOrderSummary } from "@/lib/fees";
import { formatAud, formatEventDateShort, formatEventTime } from "@/lib/format";
import { initialsFor } from "@/lib/initials";
import { EVENT_CATEGORIES, type EventPoster, type ImageFocus, type SheltuhEvent } from "@/lib/types";
import { CARD_TITLE, FORM_HINT, FORM_LABEL, TEXT_LINK } from "./form-styles";

/**
 * The New event steps' own parts, as the FINAL frames draw them (807:11955 Step 1, 807:12112 Step 2, 807:12226
 * Step 3, 807:12351 the 390 phone and 807:12529 the admin's): the panel's top ("← Your events", the title, the
 * Draft pill and when it was saved), the event's mini card in the left column, the "Preview" column with its
 * phone card, the cream "What happens next" box, and the segmented control (Booking fee, Who can find this event?).
 */

/** "Fri 5 Dec · 8–11 pm": the phone card's and the Check it row's date, in the event's zone. */
export function compactWhen(startIso: string | undefined, endIso: string | undefined, timeZone: string): string {
  if (!startIso) return "";
  const day = formatEventDateShort(startIso, timeZone);
  const clock = (iso: string) => {
    const [time, meridiem] = formatEventTime(iso, timeZone).split(/[\s\u202f]+/);
    return { time: time.replace(/:00$/, ""), meridiem: meridiem ?? "" };
  };
  const from = clock(startIso);
  if (!endIso) return `${day} · ${from.time} ${from.meridiem}`.trim();
  const to = clock(endIso);
  const sameDay = formatEventDateShort(endIso, timeZone) === day;
  if (!sameDay) return `${day} · ${from.time} ${from.meridiem}`.trim();
  const range = from.meridiem === to.meridiem ? `${from.time}–${to.time} ${to.meridiem}` : `${from.time} ${from.meridiem} – ${to.time} ${to.meridiem}`;
  return `${day} · ${range}`;
}

/** The top of the panel: the way back, the title (the event's name on the last step), Draft and when it was saved. */
export function StepsHeader({ backHref, title, saved }: { backHref: string; title: string; saved: string }) {
  return (
    <div className="flex flex-col gap-2">
      <Link
        href={backHref}
        // At its text's height (18), as drawn; its 44px target is the ::after, which takes no room.
        className="relative inline-flex items-center self-start text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground underline-offset-4 after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2 after:content-[''] hover:underline"
      >
        <span aria-hidden="true">←&nbsp;</span>Your events
      </Link>
      <h1 className="text-[2rem] leading-[1.2] font-bold tracking-[-0.06em] break-words text-foreground sm:text-[2.5rem]">{title}</h1>
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center rounded-full bg-surface p-2 text-xs leading-[1.3] font-medium tracking-[-0.0075em] text-foreground">
          Draft
        </span>
        <span className={FORM_HINT}>{saved}</span>
      </div>
    </div>
  );
}

/** The left column's card (frame "Event mini card", 232 wide): the photo (or artwork), the name, "Fri 5 Dec · Northcote". */
export function EventMiniCard({
  poster,
  imageUrl,
  imageFocus,
  title,
  line,
}: {
  poster: EventPoster;
  imageUrl?: string;
  imageFocus?: ImageFocus | null;
  title: string;
  line: string;
}) {
  return (
    <div data-event-mini-card="" className="flex flex-col gap-2 rounded-card border border-surface-border p-4">
      <EventArt
        poster={poster}
        imageUrl={imageUrl}
        imageFocus={imageFocus}
        title={title.trim() || "Untitled event"}
        fit="poster"
        className="h-29 w-full overflow-hidden rounded-control"
      />
      <p className={`${FORM_LABEL} break-words`}>{title.trim() || "Untitled event"}</p>
      <p className="font-mono text-sm leading-[1.3] text-muted">{line || "Date to be added"}</p>
    </div>
  );
}

/**
 * The phone card in the Preview column (frame "Phone preview", 320 wide): what a buyer sees first, from the form as
 * it stands. A picture of the page (aria-hidden by its column), not a second copy to read; "Preview event page" opens
 * the real page.
 */
export function PhonePreviewCard({
  event,
  tickets,
  when,
  place,
}: {
  event: SheltuhEvent;
  /** The form's named ticket types (the preview event names an unnamed one for the event page). */
  tickets: readonly Pick<SheltuhEvent["ticketTypes"][number], "id" | "name" | "priceCents" | "feePolicy">[];
  when: string;
  place: string;
}) {
  const category = EVENT_CATEGORIES.find((c) => c.value === event.category)?.label ?? event.category;
  const external = event.ticketingMode === "external";
  return (
    <div data-phone-preview="" className="flex w-full flex-col gap-4 rounded-[24px] border-control border-foreground bg-background p-4">
      <EventArt
        poster={event.poster}
        imageUrl={event.imageUrl}
        imageFocus={event.imageFocus}
        title={event.title.trim() || "Untitled event"}
        fit="poster"
        className="h-40 w-full overflow-hidden rounded-[12px]"
      />
      <span className="inline-flex self-start rounded-control border-2 border-signal bg-background px-4 py-2 text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground">
        {category}
      </span>
      <p className="text-xl leading-[1.2] font-bold tracking-[-0.0075em] break-words text-foreground">{event.title.trim() || "Untitled event"}</p>
      <p className="flex items-center gap-2 font-mono text-sm leading-[1.3] text-foreground">
        <CalendarIcon className="size-4" />
        {when || "Date to be added"}
      </p>
      <p className="flex items-center gap-2 text-sm leading-[1.3] tracking-[-0.0075em] text-foreground">
        <PinIcon className="size-4" />
        <span className="min-w-0 break-words">{place || "Venue to be added"}</span>
      </p>
      <p className="flex items-center gap-2 text-sm leading-[1.3] tracking-[-0.0075em] text-foreground">
        <span className="rounded-[4px] bg-ink p-2 text-xs leading-[1.3] font-medium tracking-[-0.0075em] text-paper">
          {initialsFor(event.organiserName) || "•"}
        </span>
        <span className="min-w-0 break-words">Hosted by {event.organiserName}</span>
      </p>
      <div className="flex flex-col gap-2 rounded-[12px] border border-surface-border p-4 text-sm leading-[1.3] tracking-[-0.0075em]">
        <p className="font-medium text-foreground">{external ? "Tickets" : "Choose your tickets"}</p>
        {external ? (
          <>
            {event.externalPriceFromCents !== undefined && (
              <p className="text-foreground">From {formatAud(event.externalPriceFromCents)}</p>
            )}
            <p className="text-muted">On {event.externalProvider ?? "the organiser’s site"}</p>
          </>
        ) : tickets.length === 0 ? (
          <p className="flex items-center justify-between gap-3">
            <span className="font-medium text-foreground">Ticket</span>
            <span className="text-muted">Add tickets in step 2</span>
          </p>
        ) : (
          tickets.map((ticket) => (
            <p key={ticket.id} className="flex items-center justify-between gap-3">
              <span className="min-w-0 font-medium break-words text-foreground">{ticket.name}</span>
              {/* What the buyer pays, all-inclusive (Australian Consumer Law), as the event page shows it. */}
              <span className="shrink-0 text-muted">{buyerPrice(ticket.priceCents, ticket.feePolicy)}</span>
            </p>
          ))
        )}
      </div>
    </div>
  );
}

/** "A$16.40", or "Free": one ticket's all-inclusive price. */
export function buyerPrice(priceCents: number, feePolicy: SheltuhEvent["ticketTypes"][number]["feePolicy"]): string {
  if (priceCents <= 0) return "Free";
  return formatAud(calculateOrderSummary(priceCents, 1, feePolicy).totalCents);
}

/** The Preview column's top: "Preview" and Hide / Show (one button, so focus stays on it), and its caption. */
export function PreviewColumnHead({ shown, onToggle, controls }: { shown: boolean; onToggle: () => void; controls: string }) {
  return (
    <>
      <div className="flex items-center justify-between gap-3 text-sm leading-[1.3] font-medium tracking-[-0.0075em] text-foreground">
        <p>Preview</p>
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={controls}
          aria-label={shown ? "Hide preview" : "Show preview"}
          onClick={onToggle}
          className={TEXT_LINK}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      {shown && <p className={FORM_HINT}>How buyers see it on a phone.</p>}
    </>
  );
}

/** The cream box under Step 3's cards (frame "What happens next"). */
export function WhatHappensNext({ lines }: { lines: string[] }) {
  return (
    <div data-what-happens-next="" className="flex flex-col gap-2 rounded-card bg-hover p-6 text-sm leading-[1.3] tracking-[-0.0075em]">
      <p className="font-medium text-foreground">What happens next</p>
      {lines.map((line) => (
        <p key={line} className="text-muted">
          {line}
        </p>
      ))}
    </div>
  );
}

/**
 * The frames' segmented control (UI / Segmented control · 1125: 1px black, radius 8, 8 inside; the chosen option
 * black with white text, radius 4): a radio group, so arrow keys move between its options.
 *
 * The chosen look comes from `value`, not from CSS `:has(:checked)`: a browser without `:has()` (Firefox before 121,
 * so ESR 115) drew no option as chosen and a disabled one as clickable. The focus ring is the radio's `peer`.
 */
export function Segmented<V extends string>({
  name,
  legend,
  value,
  options,
  onChange,
  describedBy,
}: {
  name: string;
  legend: string;
  /** The chosen option; null shows none chosen (the caller says why, as Booking fee does when tickets differ). */
  value: V | null;
  /** A `disabled` option is drawn dimmed but can't be chosen (no setting behind it yet: the caller says when it's coming). */
  options: { value: V; label: string; disabled?: boolean }[];
  onChange: (value: V) => void;
  describedBy?: string;
}) {
  return (
    <fieldset aria-describedby={describedBy} className="min-w-0">
      <legend className="sr-only">{legend}</legend>
      <div className="inline-flex max-w-full flex-wrap rounded-control border border-foreground bg-background p-2">
        {options.map((option) => {
          const chosen = value === option.value;
          return (
            <label
              key={option.value}
              data-segment={option.value}
              data-chosen={chosen ? "" : undefined}
              className={`inline-flex ${option.disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={chosen}
                disabled={option.disabled}
                onChange={() => onChange(option.value)}
                className="peer sr-only"
              />
              <span
                className={`inline-flex items-center rounded-[4px] px-6 py-2 text-sm leading-[1.3] font-medium tracking-[-0.0075em] pointer-coarse:min-h-11 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-foreground ${
                  chosen ? "bg-foreground text-background" : option.disabled ? "text-muted" : "text-foreground hover:bg-hover"
                }`}
              >
                {option.label}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

/** A Step 3 "Check it" row (frame 807:12264): its mark, the name, what it says, and the way to fix it. */
export function CheckRow({
  check,
  state,
  name,
  value,
  mono,
  action,
}: {
  /** The row's key (data-check), for its tests. */
  check: string;
  state: "done" | "todo" | "optional";
  name: string;
  value: string;
  mono?: boolean;
  action?: ReactNode;
}) {
  return (
    <li data-check={check} data-state={state} className="flex items-center gap-4">
      {state === "todo" ? (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0">
          <circle cx="12" cy="12" r="10" fill="var(--signal)" />
          <path d="M12 7v6M12 16.5v.5" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
        </svg>
      ) : (
        state === "done" ? (
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0">
            <circle cx="12" cy="12" r="10" fill="var(--ink)" />
            <path d="M7.5 12.5l3 3L16.5 9.5" fill="none" stroke="var(--paper)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : (
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" className="size-6 shrink-0 text-muted">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M8.5 12h7" strokeLinecap="round" />
          </svg>
        )
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-2 text-sm leading-[1.3] tracking-[-0.0075em]">
        <p className="font-medium text-foreground">
          {name}
          <span className="sr-only">{state === "todo" ? ": needs fixing" : state === "done" ? ": done" : ": optional"}</span>
        </p>
        <p className={`break-words ${state === "todo" ? "text-foreground" : "text-muted"} ${mono ? "font-mono tracking-normal" : ""}`}>{value}</p>
      </div>
      {action}
    </li>
  );
}

/** A card of the steps with no EditorCard chrome of its own needed (its own heading). */
export function StepsCardTitle({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h3 id={id} className={CARD_TITLE}>
      {children}
    </h3>
  );
}

/** A Check it row's way to fix it ("Add address →"): Body/S Strong, underlined. */
export const CHECK_ACTION =
  "-my-3 inline-flex min-h-11 shrink-0 items-center gap-1 text-sm leading-[1.3] font-medium tracking-[-0.0075em] whitespace-nowrap text-foreground underline underline-offset-4";

/** A Check it row's fix that moves to the field on this page (a button: it doesn't go anywhere else). */
export function CheckAction({ label, row, onClick }: { label: string; row: string; onClick: () => void }) {
  return (
    // Named with its row ("Fix: Photo and details"), starting with the words on it.
    <button type="button" aria-label={`${label}: ${row}`} onClick={onClick} className={CHECK_ACTION}>
      {label} <span aria-hidden="true">→</span>
    </button>
  );
}
