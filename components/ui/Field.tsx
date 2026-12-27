import type { ReactNode } from "react";

/**
 * Shared class for text-like controls (inputs, selects, textareas). 16px and
 * 48px tall on phones (iOS Safari zooms the page when a field under 16px takes focus), 14px and 44px from 640px
 * (brand-supplement.md §4.3).
 */
export const fieldClass =
  "w-full min-h-12 px-3 py-2.5 text-base text-foreground placeholder:text-muted focus-visible:outline-offset-0 sm:min-h-11 sm:text-sm";

/**
 * The flat field of a member's own profile editor (Settings and Profile; docs/design/account-dashboard.md): a 1px
 * edge on the card fill, 44px tall at every width. Grey-500 is the quietest grey that still marks a control's edge
 * (at least 3:1) on both themes: 4.46:1 on white, 4.70:1 on black. An error (aria-invalid) turns it --danger and
 * focus draws the site's ring, as every field (globals.css).
 */
export const flatFieldClass =
  "w-full min-h-11 border border-grey-500 px-3.5 py-2 text-base text-foreground placeholder:font-normal placeholder:text-muted focus-visible:outline-offset-0 disabled:border-surface-border sm:text-sm";
/** A flat field's label: 12/16, regular. */
export const flatLabelClass = "text-xs leading-4 text-muted";

/**
 * "11/40" under a flat field, at its right; read as "11 of 40 characters" with the field (the field's
 * aria-describedby names `id`), and not a live region, so typing isn't interrupted. Red past the limit.
 */
export function CharacterCount({ id, length, max }: { id: string; length: number; max: number }) {
  return (
    <p id={id} className={`self-end text-xs leading-4 tabular-nums ${length > max ? "text-danger" : "text-muted"}`}>
      <span aria-hidden="true">
        {length}/{max}
      </span>
      <span className="sr-only">
        {length} of {max} characters
      </span>
    </p>
  );
}

/** Labelled field wrapper: small caps label above, optional hint below. */
export function Field({
  label,
  htmlFor,
  hint,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="eyebrow text-muted">
        {label}
      </label>
      {children}
      {hint && <p className="text-sm leading-5 text-muted">{hint}</p>}
    </div>
  );
}
