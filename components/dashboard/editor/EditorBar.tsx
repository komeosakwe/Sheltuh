import type { Ref } from "react";
import { DASH_MAIN_BLEED, DASH_MAIN_INLINE } from "@/components/dashboard/ui/DashFrame";
import { useDashFrame } from "@/components/dashboard/ui/DashFrameContext";
import { EDITOR_STEPS, type EditorStep } from "./draft";

/** The bar's buttons (Label/Button: Instrument Sans Medium 16/1.3, 48 tall, radius 8). */
/** 48px tall; on a narrow phone (three buttons on step 3) a long label wraps inside it rather than spill out. */
const BUTTON =
  "inline-flex min-h-12 min-w-0 items-center justify-center rounded-control px-3 py-1 text-center text-base leading-[1.3] font-medium tracking-[-0.0075em] text-balance motion-safe:transition-colors motion-safe:duration-200 sm:h-12 sm:px-6 sm:py-0 sm:whitespace-nowrap";
const OUTLINE = `${BUTTON} border-control border-foreground bg-background text-foreground hover:bg-foreground hover:text-background`;
/** Button / Primary · 1120: orange with a black label; black with an orange label on hover. */
const PRIMARY = `${BUTTON} bg-signal text-ink hover:bg-ink hover:text-signal aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-signal aria-disabled:hover:text-ink sm:w-50`;

/**
 * The sticky action bar of the New event steps (FINAL frames 807:11955 to 807:12351, "Action bar (sticky)"): the
 * page's width, white, a 1px border/subtle line on top, 16 by 64 inside. On the left what's saved (or, on the last
 * step, what's left to fix); on the right Save draft and "Next: Tickets" (step 1), Back and "Next: Publish"
 * (step 2), Back and "Submit for review" (step 3). On a phone the buttons share the width. Save is `busy`, never
 * `disabled`, so it keeps focus while it works; Next and Back only move between steps.
 */
export default function EditorBar({
  step,
  onStep,
  saveRef,
  saving,
  saveLabel,
  showSave,
  note,
  submit,
}: {
  step: EditorStep;
  onStep: (step: EditorStep) => void;
  saveRef: Ref<HTMLButtonElement>;
  saving: boolean;
  /** The save button's words (EventEditor's saveLabel). */
  saveLabel: string;
  /** Whether this step shows the save button (an organiser's steps 2 and 3 don't: Submit for review saves). */
  showSave: boolean;
  /** The left-hand line: "Saved 2 min ago", "Not saved yet", "1 thing to fix before you can submit". */
  note: string;
  /** The last step's primary (Submit for review), when this editor has one. */
  submit?: { label: string; onClick: () => void; blocked: boolean; busy: boolean; describedBy?: string };
}) {
  const framed = useDashFrame() !== null;
  const next = step < 3 ? EDITOR_STEPS[step] : null;
  const back = step > 1 ? EDITOR_STEPS[step - 2] : null;
  return (
    <div data-edit-bar="" className={`sticky bottom-0 z-20 border-t border-surface-border bg-background ${framed ? DASH_MAIN_BLEED : ""}`}>
      <div
        className={`flex min-h-16 items-center justify-between gap-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] ${
          framed ? DASH_MAIN_INLINE : "px-4 lg:px-16"
        }`}
      >
        <p id="edit-bar-note" className="hidden text-sm leading-[1.3] tracking-[-0.0075em] text-muted sm:block">
          {note}
        </p>
        <div className="grid flex-1 auto-cols-fr grid-flow-col gap-4 sm:flex sm:flex-none sm:items-center">
          {back && (
            <button type="button" aria-label={`Back: ${back.label}`} onClick={() => onStep(back.step)} className={OUTLINE}>
              Back
            </button>
          )}
          {/* busy, not disabled: the button keeps focus while it works (a disabled one drops it to the page).
              Always there (hidden where the step has none), so Enter in a field still saves. */}
          <button
            ref={saveRef}
            type="submit"
            hidden={!showSave}
            aria-busy={saving || undefined}
            aria-disabled={saving || undefined}
            onClick={(event) => {
              if (saving) event.preventDefault();
            }}
            className={OUTLINE}
          >
            {saving ? "Saving…" : saveLabel}
          </button>
          {next && (
            <button type="button" onClick={() => onStep(next.step)} className={PRIMARY}>
              Next: {next.label}
            </button>
          )}
          {!next && submit && (
            <button
              type="button"
              aria-disabled={submit.blocked || undefined}
              aria-busy={submit.busy || undefined}
              aria-describedby={[submit.blocked ? "edit-bar-note" : "", submit.describedBy ?? ""].filter(Boolean).join(" ") || undefined}
              // Blocked, it still answers: the editor takes the person to the first thing to fix.
              onClick={() => {
                if (!submit.busy) submit.onClick();
              }}
              className={PRIMARY}
            >
              {submit.busy ? "Submitting…" : submit.label}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
