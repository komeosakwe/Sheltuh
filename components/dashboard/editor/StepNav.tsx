import { EDITOR_STEPS, type EditorStep } from "./draft";

/**
 * The editor's steps (docs/design/event-editor.md §5.3): one nav, a row of three on phones and a column
 * (the rail, under the summary) from lg. Buttons, not tabs: they only decide which cards show. The
 * current one is `aria-current="step"`; a step before it is orange, a step with errors a count. Each
 * state is also a word for screen readers (and bold / a numeral / a glyph for sighted people), never
 * colour alone. Steps are never disabled.
 */
export default function StepNav({
  current,
  onSelect,
  complete,
  errorCounts,
  admin,
}: {
  current: EditorStep;
  onSelect: (step: EditorStep) => void;
  /** Steps 1 and 2 only: nothing in them needs fixing (a marker, never a gate). */
  complete: { 1: boolean; 2: boolean };
  /** Fields needing fixing per step, after a failed save. */
  errorCounts: Record<EditorStep, number>;
  admin: boolean;
}) {
  return (
    <nav aria-label="Event steps">
      {/* A row on phones (frame 807:12351: "1 Event page · 2 Tickets · 3 Publish"), the left column's list from lg
          (frame "Steps": the number in an 8px box, mono 14; the current one black in both themes, one before it orange). */}
      <ol className="flex items-start justify-between gap-2 xl:flex-col xl:gap-4">
        {EDITOR_STEPS.map(({ step, label, description }) => {
          const isCurrent = step === current;
          const errors = errorCounts[step];
          const done = step !== 3 && complete[step] && errors === 0;
          // Drawn orange once passed (the frames mark the steps before the current one so, finished or not);
          // whether it's complete is said to screen readers.
          const passed = step < current;
          const text = step === 3 && admin ? "Check it and publish" : description;
          const state = isCurrent ? ", current step" : done ? ", complete" : "";
          return (
            <li key={step} className="min-w-0 xl:w-full">
              <button
                type="button"
                aria-current={isCurrent ? "step" : undefined}
                aria-describedby={`step-${step}-description`}
                data-step={step}
                onClick={() => onSelect(step)}
                className="group flex w-full items-center gap-2 text-left pointer-coarse:min-h-11 xl:items-start xl:gap-4"
              >
                <span
                  aria-hidden="true"
                  // 8 inside the numeral (25 × 34); the outlined one's 1px border is outside that (27 × 36), as drawn.
                  className={`flex shrink-0 items-center justify-center rounded-control p-2 font-mono text-sm leading-[1.3] ${
                    isCurrent
                      ? "h-[34px] min-w-[25px] bg-ink text-paper"
                      : passed
                        ? "h-[34px] min-w-[25px] bg-signal text-ink"
                        : "h-9 min-w-[27px] border border-foreground bg-background text-foreground group-hover:bg-hover"
                  }`}
                >
                  {step}
                </span>
                <span className="flex min-w-0 flex-col gap-2 text-sm leading-[1.3] tracking-[-0.0075em]">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={isCurrent ? "font-medium text-foreground" : "text-muted xl:font-medium"}>
                      {label}
                      <span className="sr-only">
                        {state}
                        {errors > 0 && `, ${errors} ${errors === 1 ? "field needs" : "fields need"} fixing`}
                      </span>
                    </span>
                    {errors > 0 && (
                      <span
                        aria-hidden="true"
                        data-step-errors={errors}
                        className="inline-flex rounded-full bg-signal px-1.5 text-xs leading-[1.3] font-medium text-ink"
                      >
                        {errors}
                      </span>
                    )}
                  </span>
                  <span id={`step-${step}-description`} aria-hidden="true" className="hidden text-muted xl:block">
                    {text}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
