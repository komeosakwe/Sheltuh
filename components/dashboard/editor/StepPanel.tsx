import { type ReactNode, type Ref } from "react";
import { type EditorStep } from "@/components/dashboard/editor/draft";

/**
 * One step's panel: its title and intro, then its cards. Hidden (never unmounted) unless it's the current
 * step, so what was typed, the pending photo and the clip draft stay while the person moves around.
 */
export function StepPanel({
  n,
  step,
  title,
  intro,
  titleRef,
  children,
}: {
  n: EditorStep;
  step: EditorStep;
  title: string;
  intro?: ReactNode;
  titleRef: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  return (
    // Its cards 16 apart on a phone (frame 807:12351), 24 from 1280 (807:11955).
    <div hidden={step !== n} data-step-panel={n} className="flex flex-col gap-4 xl:gap-6">
      {/* The frames give a step no heading of its own (the step list says where you are): one for screen readers,
          focused when the step changes. */}
      <h2 ref={step === n ? titleRef : undefined} tabIndex={-1} className="sr-only">
        {title}
      </h2>
      {intro && <p className="text-sm leading-[1.3] tracking-[-0.0075em] text-muted">{intro}</p>}
      {children}
    </div>
  );
}
