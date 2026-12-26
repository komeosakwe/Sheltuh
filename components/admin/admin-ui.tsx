import type { FormEvent, ReactNode, Ref } from "react";
import { buttonClass } from "@/components/ui/Button";
import { CheckIcon } from "@/components/dashboard/ui/icons";
import { SearchIcon } from "./admin-icons";

/**
 * The admin console's shared parts, as Latte's FINAL "05 · Admin console" frames draw them
 * (807:10885, light; 816:37515, dark): the type styles, buttons, status chips, search field,
 * list heading, card and empty state, so every admin page looks and behaves alike.
 */

/**
 * The frames' type styles (Figma letter spacing -0.75% is -0.0075em; Heading/H1's -6% is -0.06em).
 * Whole class names, so Tailwind finds them here.
 */
export const T = {
  /** Heading/H1: Instrument Sans Bold 40/1.2, -6%; 32 on phones (the 390 frame). */
  h1: "text-[2rem] leading-[1.2] font-bold tracking-[-0.06em] md:text-[2.5rem]",
  /** Heading/H3: Bold 24/1.2. */
  h3: "text-2xl leading-[1.2] font-bold tracking-[-0.0075em]",
  /** Heading/H4: Bold 20/1.2. */
  h4: "text-xl leading-[1.2] font-bold tracking-[-0.0075em]",
  /** Body/M: Regular 16/1.3. */
  bodyM: "text-base leading-[1.3] tracking-[-0.0075em]",
  /** Body/S: Regular 14/1.3. */
  bodyS: "text-sm leading-[1.3] tracking-[-0.0075em]",
  /** Body/S Strong: Medium 14/1.3. */
  bodySStrong: "text-sm leading-[1.3] font-medium tracking-[-0.0075em]",
  /** Label/Button: Medium 16/1.3. */
  label: "text-base leading-[1.3] font-medium tracking-[-0.0075em]",
  /** Label/Tag: Medium 12/1.3. */
  tag: "text-xs leading-[1.3] font-medium tracking-[-0.0075em]",
  /** Mono/S: IBM Plex Mono 12/1.3. */
  monoS: "font-mono text-xs leading-[1.3]",
  /** Mono/M: IBM Plex Mono 14/1.3. */
  monoM: "font-mono text-sm leading-[1.3]",
} as const;

/**
 * The frames' buttons, 48px, radius 8, Label/Button: `primary` ("Button / Primary · 1120": orange with a
 * black label, black with an orange label on hover), `outline` ("UI / Block button": a 1px foreground
 * edge, filled on hover). On the ui/Button classes (busy and disabled states), with the frames' sizes.
 */
export function adminButtonClass(kind: "primary" | "outline", extra = "") {
  return buttonClass(
    kind === "primary" ? "signal" : "outline",
    "md",
    `min-h-12 px-4 py-0 font-medium leading-[1.3] tracking-[-0.0075em] whitespace-nowrap ${kind === "outline" ? "border" : ""} ${extra}`,
  );
}

/** A quiet text action beside the buttons (the review row's Reject): Body/S Strong, underlined, a 44px target. */
export const adminTextButtonClass = `inline-flex min-h-11 items-center rounded-control px-1 ${T.bodySStrong} text-foreground underline underline-offset-2 hover:decoration-2`;

/** A list item's card: the page colour, a 1px border/subtle edge, radius 16 ("Review item"). */
export const adminCardClass = "rounded-card border border-surface-border bg-background";

/** A little pill beside a title ("Resubmitted", "Waiting"): Label/Tag on cream (the card-hover fill), 8px in. */
export const adminTagClass = `inline-flex shrink-0 items-center rounded-full bg-hover p-2 ${T.tag} text-foreground`;

/**
 * The status filters ("Chip"): Body/S Strong in a 1px foreground edge, 16 by 8 in, radius 8; the chosen
 * one filled with the foreground (black with a white label in Light, white with black in Dark). Each a
 * toggle (aria-pressed), so the choice is announced, not only shown. `count`: what's in it, where the
 * API says ("Pending · 2"); left off where it doesn't. 44px tall on a touch screen.
 */
export function AdminChips({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div role="group" aria-label={label} className={`flex flex-wrap gap-2 ${className}`.trim()}>
      {children}
    </div>
  );
}

export function AdminChip({
  pressed,
  count,
  onClick,
  children,
}: {
  pressed: boolean;
  count?: number | null;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={`inline-flex items-center rounded-control border border-foreground px-4 py-2 text-left whitespace-nowrap ${T.bodySStrong} motion-safe:transition-colors pointer-coarse:min-h-11 ${
        pressed ? "bg-foreground text-background" : "bg-background text-foreground hover:bg-hover"
      }`}
    >
      <span>
        {children}
        {/* The space outside the span, so the name reads "Sent · 7", not "Sent· 7". */}
        {count != null && (
          <>
            {" "}
            <span className="tabular-nums">{`· ${count.toLocaleString("en-AU")}`}</span>
          </>
        )}
      </span>
    </button>
  );
}

/**
 * A list's search ("Search"): one field with a 1px foreground edge, radius 8, 16px in, the 20px
 * magnifier at its left and the label as its placeholder (text/disabled) and accessible name. The
 * magnifier is the submit button (`submitLabel`), so Enter or a tap searches; `trailing` sits inside
 * the field at its right (Clear search), so the browser's own blue ✕ is left out. `error`: said under it, and the field is marked invalid.
 */
export function AdminSearch({
  formLabel,
  inputId,
  label,
  submitLabel = "Search",
  value,
  onChange,
  onSubmit,
  inputRef,
  maxLength,
  placeholder,
  mono = false,
  error,
  trailing,
}: {
  formLabel: string;
  inputId: string;
  label: string;
  submitLabel?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  inputRef?: Ref<HTMLInputElement>;
  maxLength?: number;
  /** The field's placeholder, when it isn't the label (an example reference). */
  placeholder?: string;
  /** Machine codes (an order reference): IBM Plex Mono. */
  mono?: boolean;
  error?: string | null;
  trailing?: ReactNode;
}) {
  const errorId = `${inputId}-error`;
  return (
    <form role="search" aria-label={formLabel} noValidate onSubmit={onSubmit} className="flex flex-col gap-2">
      <div className="relative flex items-center">
        <label htmlFor={inputId} className="sr-only">
          {label}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          name="q"
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={maxLength}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder ?? label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          className={`h-[3.375rem] w-full rounded-control border border-foreground bg-background py-4 pl-11 ${T.bodyM} text-foreground placeholder:text-disabled focus-visible:outline-offset-0 [&::-webkit-search-cancel-button]:appearance-none ${
            trailing ? "pr-36" : "pr-4"
          } ${mono ? "font-mono" : ""}`}
        />
        <button
          type="submit"
          aria-label={submitLabel}
          className="absolute left-1 grid size-11 place-items-center rounded-control text-foreground hover:bg-hover"
        >
          <SearchIcon className="size-5" />
        </button>
        {trailing && <div className="absolute right-1.5 flex items-center">{trailing}</div>}
      </div>
      {error && (
        <p id={errorId} role="alert" className="text-sm text-danger error-icon">
          {error}
        </p>
      )}
    </form>
  );
}

/** A form field ("Input"): 1px foreground edge, radius 8, 16px in, Body/M, its placeholder in text/disabled. */
export const adminInputClass = `min-h-[3.375rem] w-full rounded-control border border-foreground bg-background p-4 ${T.bodyM} text-foreground placeholder:text-disabled focus-visible:outline-offset-0`;

/** The small text button inside a search field (Clear search). */
export const adminFieldButtonClass = `inline-flex min-h-11 items-center rounded-control px-3 ${T.bodySStrong} underline underline-offset-2 hover:bg-hover`;

/**
 * A list's heading ("Section title"): Heading/H3, what's in it in text/secondary 8px after it
 * ("Pending applications 1"), an optional Mono/S note at its right (Newest first), 16px over a 1px
 * border/strong rule. Focusable (tabIndex -1) so focus can go to it once the last item has left.
 */
export function AdminSectionHead({
  id,
  headingRef,
  title,
  count,
  more = false,
  note,
  level = 2,
}: {
  id: string;
  headingRef?: Ref<HTMLHeadingElement>;
  title: string;
  /** How many are shown; null while it loads. */
  count?: number | null;
  /** There are more to load: the count is followed by "+". */
  more?: boolean;
  note?: string;
  level?: 2 | 3;
}) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-foreground pb-4">
      <Heading id={id} ref={headingRef} tabIndex={-1} className={`min-w-0 break-words outline-offset-2 ${T.h3}`}>
        {title}
        {/* A real space, so the heading's name is "Pending applications 3"; with ml-0.5 it makes the 8px gap. */}
        {count != null && " "}
        {count != null && (
          <span className="ml-0.5 text-muted tabular-nums">
            {count.toLocaleString("en-AU")}
            {more ? "+" : ""}
          </span>
        )}
      </Heading>
      {note && <p className={`hidden md:block ${T.monoS} text-muted`}>{note}</p>}
    </div>
  );
}

/**
 * An empty list ("Admin / Empty state · 1201", the same for every admin list): a surface/muted
 * panel, radius 16, 48 by 24 in, its parts 16px apart and centred: a page-coloured circle with the
 * 24px check, the title (Heading/H4) and a line in Body/S, text/secondary.
 */
export function AdminEmpty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-card bg-surface px-6 py-12 text-center">
      <span aria-hidden="true" className="grid size-14 place-items-center rounded-full bg-background text-foreground">
        <CheckIcon className="size-6" />
      </span>
      <p className={T.h4}>{title}</p>
      {children && <div className={`${T.bodyS} text-muted`}>{children}</div>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/**
 * A figure at the top of a page ("A$0 · Owed to organisers"): a card with a 1px border/subtle edge,
 * radius 16, 24px in; the value in Heading/H1 weight (40, bold, -6%), the label in Body/S Strong and
 * a helper line in Body/S, text/secondary, 8px apart. Three to a row from md, one under another on a phone.
 */
export function AdminStats({ label, children }: { label: string; children: ReactNode }) {
  return (
    <dl aria-label={label} className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-6">
      {children}
    </dl>
  );
}

export function AdminStat({ value, label, helper }: { value: string; label: string; helper: ReactNode }) {
  return (
    <div className={`${adminCardClass} flex flex-col gap-2 p-6`}>
      <dt className={`order-2 ${T.bodySStrong}`}>{label}</dt>
      <dd className="order-1 text-[2.5rem] leading-[1.2] font-bold tracking-[-0.06em] tabular-nums">{value}</dd>
      <dd className={`order-3 ${T.bodyS} text-muted`}>{helper}</dd>
    </div>
  );
}
