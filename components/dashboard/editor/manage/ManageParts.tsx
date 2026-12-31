import Link from "next/link";
import type { ReactNode } from "react";
import EventArt from "@/components/EventArt";
import { STAGE_PILL } from "@/components/dashboard/event-stage";
import { ChevronRightIcon } from "@/components/dashboard/ui/icons";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import type { DashTone } from "@/components/dashboard/ui/tones";
import type { OrganiserEventStage } from "@/lib/api/types";
import { EVENTS_HREF, manageEventHref } from "@/lib/organiser-nav";
import type { EventPoster, ImageFocus } from "@/lib/types";
import { eventCategoryChoices, eventCategoryLabel, type EventCategory } from "@/lib/types";

/**
 * The Manage event page's parts (Latte's FINAL frames 807:11475 Overview, 807:11533 Changes needed,
 * 807:12470 New event (empty) and 941:30939 More menu open, with their dark twins in 816:38020).
 * Presentational: EventEditor owns the form and says what each part shows and does.
 */

/** Body/S Strong and Label/Tag as the frames set them (Instrument Sans Medium, 1.3, −0.75%). */
export const BODY_S_STRONG = "text-sm leading-[1.3] font-medium tracking-[-0.0075em]";
const LABEL_TAG = "text-xs leading-[1.3] font-medium tracking-[-0.0075em]";

/**
 * The frame's 48px buttons ("Button · View event page", "More ⋯", "Save changes", "Edit cover"): 24px in,
 * radius 8, Label/Tag. Outline: the 1.5px stroke on the page colour (filled on hover, as the Secondary
 * button is); signal: the orange fill with a black label in both themes, black with an orange label on hover, as drawn.
 */
export function manageButtonClass(variant: "outline" | "signal", className = "") {
  const look =
    variant === "signal"
      ? "border-signal bg-signal text-ink hover:border-ink hover:bg-ink hover:text-signal"
      : "border-foreground bg-background text-foreground hover:bg-foreground hover:text-background";
  return `inline-flex h-12 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-control border-control px-6 ${LABEL_TAG} motion-safe:transition-colors motion-safe:duration-200 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-background aria-disabled:hover:text-foreground ${look} ${className}`
    .replace(/\s+/g, " ")
    .trim();
}

/** The stage pill as the Manage frames draw it: 24px tall, 8px in, radius 8; a draft in the green the frame gives it. */
export function ManageStagePill({ stage }: { stage: OrganiserEventStage }) {
  const pill = STAGE_PILL[stage];
  const tone: DashTone = stage === "draft" ? "green" : pill.tone;
  return (
    <StatusPill tone={tone} className="h-6 rounded-control! px-2! py-0!">
      {pill.label}
    </StatusPill>
  );
}

/**
 * The top bar (frame: "Top bar", 100 tall): "← Your events" (Body/S Strong) and the stage pill, then the
 * page's actions on the right (View event page, More ⋯, the orange action). Wraps on a phone: the actions
 * go under the way back.
 */
export function ManageTopBar({ stage, actions }: { stage: OrganiserEventStage; actions: ReactNode }) {
  return (
    <div data-manage-top-bar="" className="flex flex-wrap items-center gap-4 lg:min-h-25">
      <div className="flex min-w-0 items-center gap-4">
        <Link href={EVENTS_HREF} className={`inline-flex min-h-11 items-center text-foreground underline-offset-4 hover:underline ${BODY_S_STRONG}`}>
          <span aria-hidden="true">←&nbsp;</span>Your events
        </Link>
        <ManageStagePill stage={stage} />
      </div>
      <div className="flex basis-full flex-wrap items-center justify-start gap-4 sm:flex-1 sm:basis-auto sm:justify-end">{actions}</div>
    </div>
  );
}

export interface ManageTab {
  key: string;
  label: string;
  /** "52": shown after a middle dot ("Orders · 52"). */
  count?: number;
  /** The tab's page; none while it has nothing to show yet (a draft): drawn in text/disabled, as frame 807:12470. */
  href?: string;
}

const TAB = `inline-flex min-h-11 items-center gap-1 whitespace-nowrap rounded-control px-4 py-2 sm:min-h-8 ${LABEL_TAG}`;

/**
 * The tabs row (frame: "Tabs"): Overview (this page, black with a white label), then the event's other
 * pages (Insights, Orders · N, Check-in), outlined. Each is its own page, so they're links in
 * a nav, the current one aria-current="page" (not an ARIA tablist, which would promise panels here). A tab
 * with nothing to show yet is text, in text/disabled.
 */
export function ManageTabs({ eventId, tabs }: { eventId: string; tabs: ManageTab[] }) {
  return (
    <nav aria-label="Event pages">
      <ul className="flex flex-wrap gap-2">
        <li>
          <Link href={manageEventHref(eventId)} aria-current="page" className={`${TAB} bg-foreground text-background`}>
            Overview
          </Link>
        </li>
        {tabs.map((tab) => {
          const words = (
            <>
              {tab.label}
              {tab.count !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{tab.count.toLocaleString("en-AU")}</span>
                </>
              )}
            </>
          );
          return (
            <li key={tab.key}>
              {tab.href ? (
                <Link href={tab.href} data-manage-tab={tab.key} className={`${TAB} border-control border-foreground bg-background text-foreground hover:bg-surface`}>
                  {words}
                </Link>
              ) : (
                <span data-manage-tab={tab.key} aria-disabled="true" className={`${TAB} border-control border-foreground bg-background text-disabled`}>
                  {words}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** "Wed 25 Nov": the day the team said it, in the frame's words. */
export function noteDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "Australia/Melbourne" }).formatToParts(date);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("weekday")} ${part("day")} ${part("month")}`;
}

/**
 * Sheltüh's note on top of the page (frame 807:11533, "Changes needed banner": the 2px orange stroke,
 * radius 16, 24px in, the warning mark, then Body/S Strong and two Body/S lines in text/secondary): Changes
 * needed (it was rejected), or Taken off Sheltüh (an unpublished draft with a note).
 */
export function ModerationNote({
  kind,
  note,
  at,
}: {
  kind: "changes_needed" | "taken_off";
  note: string;
  /** When the team said it (the newest rejected or unpublished entry in the event's log). */
  at?: string;
}) {
  const day = at ? noteDay(at) : "";
  return (
    <section
      aria-labelledby="moderation-note-title"
      data-moderation-note={kind}
      className="flex gap-4 rounded-card border-2 border-signal bg-background p-6 text-sm leading-[1.3] tracking-[-0.0075em] text-foreground"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 3.5 2.5 20h19Z" />
        <path d="M12 10v4.5M12 17.25v.01" />
      </svg>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <h2 id="moderation-note-title" className="font-medium">
          {kind === "changes_needed" ? "Changes needed before this can go live" : "Taken off Sheltüh"}
        </h2>
        <p className="break-words whitespace-pre-wrap text-muted">
          From the Sheltüh team{day ? `, ${day}` : ""}: &ldquo;{note}&rdquo;
        </p>
        <p className="text-muted">
          {kind === "changes_needed"
            ? "Fix the highlighted item, then Resubmit for review. Most events are reviewed within 1 business day."
            : "Fix what it says, then send it for review again. Most events are reviewed within 1 business day."}
        </p>
      </div>
    </section>
  );
}

/** The cream title block (frame: "Title", cream, radius 16, 24px in, 16 between): the name, then the category. */
export function TitleBlock({ title, category }: { title: ReactNode; category: ReactNode }) {
  return (
    <div data-title-block="" className="flex flex-col gap-4 rounded-card bg-hover p-6 text-foreground">
      {title}
      {category}
    </div>
  );
}

/**
 * The title's look: Display/M as the frame sets it (Bootzy, 56 on 1.05), in the case it's typed; 40 on a phone. The
 * frame's −6% tracking isn't applied: the Bootzy file we ship is narrower than the one the frames were drawn with,
 * and at −6% its letters run into each other ("Late" reads "Lae"); it takes the display styles' +2%
 * (--display-tracking, globals.css).
 */
export const MANAGE_TITLE_CLASS =
  "[font-family:var(--face-display)] text-[2.5rem] leading-[1.05] font-normal tracking-(--display-tracking) break-words [font-synthesis-weight:none] md:text-[3.5rem]";

/**
 * The category as chips (frames: "Dash / Chip" on the Manage page, 12px; "UI / Category chip · 1125" in the
 * New event form, 14px in three equal columns): one chip per category, the chosen one with the 2px orange
 * stroke, the rest the 1px black one. A radio group (native radios, visually hidden), so arrow keys move
 * the choice and it's read as a group; the chip shows keyboard focus. `readOnly`: the same chips, as text.
 */
export function CategoryChips({
  value,
  onChange,
  legend = "Category",
  legendVisible = false,
  readOnly = false,
  look = "manage",
}: {
  value: EventCategory;
  onChange?: (category: EventCategory) => void;
  legend?: string;
  legendVisible?: boolean;
  readOnly?: boolean;
  look?: "manage" | "form";
}) {
  const chip = (checked: boolean) =>
    `inline-flex items-center justify-center rounded-control bg-background px-4 py-2 font-medium leading-[1.3] tracking-[-0.0075em] whitespace-nowrap text-foreground ${
      // The form's are 36 tall as drawn (44 on a touch screen); the Manage page's keep their own sizes.
      look === "form" ? "min-h-9 text-sm pointer-coarse:min-h-11" : "min-h-11 text-xs sm:min-h-8"
    } ${checked ? "border-2 border-signal" : "border border-foreground"}`;
  // The offered categories, plus this event's own if it's a retired one (kept until another is picked).
  const choices = eventCategoryChoices(value);
  const row = look === "form" ? "flex flex-wrap gap-2 sm:grid sm:grid-cols-3" : "flex flex-wrap gap-2";
  if (readOnly || !onChange) {
    return (
      <div className="min-w-0">
        <p className="sr-only">
          {legend}: {eventCategoryLabel(value)}
        </p>
        <ul aria-hidden="true" className={row}>
          {choices.map((category) => (
            <li key={category.value} data-category-chip={category.value} className={chip(category.value === value)}>
              {category.label}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <fieldset id="category" className="min-w-0">
      <legend className={legendVisible ? `mb-2 text-foreground ${BODY_S_STRONG}` : "sr-only"}>{legend}</legend>
      <div className={row}>
        {choices.map((category) => {
          const checked = category.value === value;
          return (
            <label
              key={category.value}
              data-category-chip={category.value}
              className={`${chip(checked)} cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-foreground ${
                checked ? "" : "hover:bg-surface"
              }`}
            >
              <input
                type="radio"
                name="category"
                value={category.value}
                checked={checked}
                onChange={() => onChange(category.value)}
                className="sr-only"
              />
              {category.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const ROW = "flex w-full min-h-14 items-center gap-4 rounded-control bg-background px-6 py-4 text-left text-foreground";

/**
 * A field row (frames: "Field · calendar", "· pin", "· users", "· ticket", "· host"): the 1.5px border/subtle
 * stroke, radius 8, 24 × 16 in, a 24px icon, what it says (Body/L 18, or Mono/M 14 for the date and the
 * venue) and a chevron. A button that opens its editor (`onOpen`), a link to `href`, or plain text with
 * no chevron when there's nothing to open. `name` goes before the words for screen readers ("Date and
 * time: Sat 14 Nov…"), so the row says what it's for. `flagged`: the item Sheltüh asked to fix (frame
 * 807:11533: the 2px orange stroke).
 */
export function FieldRow({
  icon,
  name,
  children,
  mono = false,
  placeholder = false,
  flagged = false,
  onOpen,
  controls,
  href,
  id,
}: {
  icon: ReactNode;
  name: string;
  children: ReactNode;
  /** Functional details (the date, the venue) in IBM Plex Mono, as drawn. */
  mono?: boolean;
  /** Nothing to say yet ("Add date and time"): Body/L in text/secondary. */
  placeholder?: boolean;
  flagged?: boolean;
  onOpen?: () => void;
  /** The panel it opens. */
  controls?: string;
  href?: string;
  id?: string;
}) {
  const text = (
    <span
      className={`min-w-0 flex-1 break-words leading-[1.3] ${
        mono && !placeholder ? "font-mono text-sm" : "text-base tracking-[-0.0075em] sm:text-lg"
      } ${placeholder && !flagged ? "text-muted" : ""}`}
    >
      <span className="sr-only">{name}: </span>
      {children}
    </span>
  );
  const look = `${ROW} ${flagged ? "border-2 border-signal" : "border-control border-surface-border"}`;
  const iconBox = <span className="flex size-6 shrink-0 items-center justify-center [&>svg]:size-6">{icon}</span>;
  if (onOpen) {
    return (
      <button id={id} type="button" data-field-row={name} aria-haspopup="dialog" aria-controls={controls} onClick={onOpen} className={`${look} hover:bg-surface`}>
        {iconBox}
        {text}
        <ChevronRightIcon className="size-6 shrink-0" />
      </button>
    );
  }
  if (href) {
    return (
      <Link id={id} href={href} data-field-row={name} className={`${look} hover:bg-surface`}>
        {iconBox}
        {text}
        <ChevronRightIcon className="size-6 shrink-0" />
      </Link>
    );
  }
  return (
    <div id={id} data-field-row={name} className={look}>
      {iconBox}
      {text}
    </div>
  );
}

/**
 * A setting row on the right (frames: "Option · …"): the 1.5px border/subtle stroke, radius 8, 24 in on the
 * left and 16 on the right, 16 top and bottom, a 24px icon, its name (Body/S Strong) and its control.
 */
export function OptionRow({ icon, label, labelId, children }: { icon: ReactNode; label: string; labelId: string; children: ReactNode }) {
  return (
    <div
      data-option-row={label}
      className="flex min-h-15 flex-wrap items-center gap-4 rounded-control border-control border-surface-border bg-background py-4 pr-4 pl-6 text-foreground"
    >
      <span className="flex size-6 shrink-0 items-center justify-center [&>svg]:size-6">{icon}</span>
      <span id={labelId} className={`min-w-24 flex-1 ${BODY_S_STRONG}`}>
        {label}
      </span>
      <div className="ml-auto flex max-w-full">{children}</div>
    </div>
  );
}

/** The look of a setting's control (frame: "Select": the 1.5px black stroke, radius 8, 16 × 8 in, Label/Button 16 Medium, a 20px chevron). */
export const OPTION_CONTROL_CLASS =
  "inline-flex min-h-11 max-w-full items-center gap-2 rounded-control border-control border-foreground bg-background px-4 py-2 text-left text-base leading-[1.3] font-medium tracking-[-0.0075em] text-foreground hover:bg-surface sm:min-h-10";

/**
 * The cover (frame: "Cover", 400 × 400, radius 16): the event's photo cropped round its focus point, or its
 * generated artwork, with "Edit cover" on it (12 from the corner) while it can be edited. With no photo
 * yet on an event that can be edited (frame 807:12470), the dashed surface/muted box with "Add cover
 * photo" in the middle.
 */
export function CoverCard({
  poster,
  imageUrl,
  imageFocus,
  title,
  onEdit,
  empty = false,
}: {
  poster: EventPoster;
  imageUrl?: string;
  imageFocus?: ImageFocus | null;
  title: string;
  onEdit?: () => void;
  /** No photo chosen yet: the empty box (only while it can be edited). */
  empty?: boolean;
}) {
  if (empty && onEdit) {
    return (
      <div data-cover="empty" className="flex aspect-square w-full items-center justify-center rounded-card border border-dashed border-surface-border bg-surface">
        <button type="button" aria-haspopup="dialog" aria-controls="panel-cover" onClick={onEdit} className={manageButtonClass("outline")}>
          Add cover photo
        </button>
      </div>
    );
  }
  return (
    <div data-cover="" className="relative aspect-square w-full overflow-clip rounded-card">
      <EventArt poster={poster} imageUrl={imageUrl} imageFocus={imageFocus} title={title || "Untitled event"} fit="cover" className="size-full" />
      {onEdit && (
        <button type="button" aria-haspopup="dialog" aria-controls="panel-cover" onClick={onEdit} className={manageButtonClass("outline", "absolute right-3 bottom-3")}>
          Edit cover
        </button>
      )}
    </div>
  );
}
