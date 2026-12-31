"use client";

import {
  ACCESS_DETAILS_MAX_LENGTH,
  normaliseAccessDetails,
  normaliseSummary,
  SUMMARY_MAX_LENGTH,
} from "@/lib/listing-fields";
import { ABOUT_MIN_WORDS } from "@/lib/listing-requirements";
import { FORM_HINT, FORM_INPUT, FORM_LABEL } from "@/components/dashboard/editor/form-styles";

/**
 * The event's listing fields in the editor (docs/architecture.md, "Event listing fields" and "Listing
 * requirements"): the one-line summary and the access details, each with its hint and a counter, as the line on the
 * ticket has. Their ids are their error keys, so the error summary and a save's focus find them.
 */

/** The summary's input (and its error key). */
export const SUMMARY_ID = "summary";
/** The access details' textarea (and its error key). */
export const ACCESS_DETAILS_ID = "accessDetails";

/**
 * Said under each while the database can't store them yet (a save was refused with `listing_fields_unavailable`):
 * publishing doesn't need them then, and what's typed goes when the page does.
 */
export const LISTING_FIELD_LATER_NOTE =
  "We can\u2019t save this yet, and you can publish without it. Copy it somewhere if you want to keep it. It\u2019s lost when you leave this page.";

/** Said by the buttons when a save was refused for them: nothing was saved, and the next save leaves them out. */
export const LISTING_FIELDS_LATER_ERROR =
  "Nothing was saved: the summary and access details can\u2019t be saved yet. What you typed is still here. Save again to save everything else.";

/** The counter is read out (politely) only this close to the limit, not on every keystroke. */
const NEAR_LIMIT = 10;

interface FieldProps {
  value: string;
  onChange: (text: string) => void;
  /** The field's error (the form's or the API's), shown under it and read with it. */
  error?: string;
  /** An organiser's draft: it's needed to publish, and the hint says so (not while `later`: it isn't then). */
  required: boolean;
  /** The database can't store it yet: kept here, not sent, not needed to publish, and said so. */
  later: boolean;
}

/** Code points, as the limit counts them (after cleaning, as the API stores it). */
function codePoints(text: string | null): number {
  return text ? Array.from(text).length : 0;
}

function describedBy(id: string, error: string | undefined, later: boolean): string {
  return [`${id}-hint`, later ? `${id}-later` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ");
}

/** "12/100" (read as "12 of 100 characters"), turning to the danger colour past the limit; said aloud only near it. */
function CharacterCount({ id, used, max }: { id: string; used: number; max: number }) {
  const left = max - used;
  return (
    <>
      <p data-count={id} className={`shrink-0 text-xs leading-4 tabular-nums ${left < 0 ? "text-danger" : "text-muted"}`}>
        <span aria-hidden="true">
          {used}/{max}
        </span>
        <span className="sr-only">
          {used} of {max} characters
        </span>
      </p>
      <p aria-live="polite" className="sr-only">
        {left < 0
          ? `${-left} ${-left === 1 ? "character" : "characters"} too many`
          : left <= NEAR_LIMIT
            ? `${left} ${left === 1 ? "character" : "characters"} left`
            : ""}
      </p>
    </>
  );
}

function FieldFoot({ id, hint, used, max, error, later }: { id: string; hint: string; used: number; max: number; error?: string; later: boolean }) {
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <p id={`${id}-hint`} className={FORM_HINT}>
          {hint}
        </p>
        <CharacterCount id={id} used={used} max={max} />
      </div>
      {later && (
        <p id={`${id}-later`} className="text-sm leading-[1.3] text-foreground">
          {LISTING_FIELD_LATER_NOTE}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm leading-[1.3] tracking-[-0.0075em] text-foreground error-icon">
          {error}
        </p>
      )}
    </>
  );
}

/** "Summary": one line (a pasted line break becomes a space, as the API does), up to SUMMARY_MAX_LENGTH characters. */
export function SummaryField({ value, onChange, error, required, later }: FieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={SUMMARY_ID} className={FORM_LABEL}>
        Summary
      </label>
      <input
        id={SUMMARY_ID}
        type="text"
        value={value}
        // No native maxLength: it counts UTF-16 units, not the code points the limit counts. Checked on save.
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(SUMMARY_ID, error, later)}
        onChange={(e) => onChange(e.target.value.replace(/[\r\n]+/g, " "))}
        className={FORM_INPUT}
      />
      <FieldFoot
        id={SUMMARY_ID}
        hint={`One line that sums up your event. No links.${required && !later ? " Needed to publish." : ""}`}
        used={codePoints(normaliseSummary(value))}
        max={SUMMARY_MAX_LENGTH}
        error={error}
        later={later}
      />
    </div>
  );
}

/** "Access details": a few short lines, up to ACCESS_DETAILS_MAX_LENGTH characters. */
export function AccessDetailsField({ value, onChange, error, required, later }: FieldProps) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={ACCESS_DETAILS_ID} className={FORM_LABEL}>
        Access details
      </label>
      <textarea
        id={ACCESS_DETAILS_ID}
        rows={3}
        value={value}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(ACCESS_DETAILS_ID, error, later)}
        onChange={(e) => onChange(e.target.value)}
        className={`${FORM_INPUT} field-sizing-content min-h-20 resize-none`}
      />
      <FieldFoot
        id={ACCESS_DETAILS_ID}
        hint={`For example: step-free entry, accessible toilet, stairs to the stage. If there are stairs or no accessible toilet, say so. No links.${required && !later ? " Needed to publish." : ""}`}
        used={codePoints(normaliseAccessDetails(value))}
        max={ACCESS_DETAILS_MAX_LENGTH}
        error={error}
        later={later}
      />
    </div>
  );
}

/** About's word count, for the description: "42/50 words" while it's short of what publishing needs, else "120 words". */
export function wordCountText(words: number, required: boolean): string {
  return required && words < ABOUT_MIN_WORDS ? `${words}/${ABOUT_MIN_WORDS} words` : `${words} ${words === 1 ? "word" : "words"}`;
}

/** The description's word counter's id, in its textarea's aria-describedby. */
export const DESCRIPTION_COUNT_ID = "description-count";

/**
 * About's word counter (wordCountText), read as "14 of 50 words" (as CharacterCount reads its own), by its id in the
 * description's aria-describedby. Not live: the count is read with the field, never on each keystroke. `note`: more
 * words shown after it, hidden from screen readers (the field's hint says them).
 */
export function WordCount({ words, required, className, note }: { words: number; required: boolean; className: string; note?: string }) {
  const short = required && words < ABOUT_MIN_WORDS;
  return (
    <p id={DESCRIPTION_COUNT_ID} data-count="description" className={className}>
      <span aria-hidden="true">
        {wordCountText(words, required)}
        {note}
      </span>
      <span className="sr-only">{short ? `${words} of ${ABOUT_MIN_WORDS} words` : wordCountText(words, required)}</span>
    </p>
  );
}
