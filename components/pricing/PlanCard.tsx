"use client";

import { useEffect, useState, type FocusEvent, type ReactNode } from "react";
import { useMotionOk } from "@/components/ui/useMotionOk";
import { PLAN_KEYS, PLAN_NAMES, type PlanKey } from "./pricing-content";

/** How long the card shows one plan before it turns to the other by itself, in ms. */
export const PLAN_TURN_MS = 4000;

/**
 * /pricing's black card: Pro or Enterprise, one at a time, chosen with the switch at its top (two toggle buttons, the
 * white square sliding to the chosen one). Until someone chooses, the card turns to the other plan every 4 seconds,
 * waiting while the pointer is over it or keyboard focus is inside it (a link must never leave from under someone),
 * and never for a visitor who has asked for less motion: they get Pro, and the switch. The panels come from the
 * server (PlanPanel); the one not showing is inert, so it is out of the tab order and unread.
 */
export default function PlanCard({
  panels,
  names = PLAN_NAMES,
}: {
  panels: Record<PlanKey, ReactNode>;
  /** The switch's words for each side: PLAN_NAMES, or the second side's stand-in (PricingPage's managed marketing). */
  names?: Record<PlanKey, string>;
}) {
  const [plan, setPlan] = useState<PlanKey>("pro");
  const [picked, setPicked] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const motionOk = useMotionOk();
  const turning = motionOk && !picked && !hovered && !focused;

  useEffect(() => {
    if (!turning) return;
    const timer = window.setInterval(() => setPlan((now) => (now === "pro" ? "enterprise" : "pro")), PLAN_TURN_MS);
    return () => window.clearInterval(timer);
  }, [turning]);

  function leave(event: FocusEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  }

  return (
    <div
      data-surface="ink"
      data-ink-lift=""
      data-plan-card={plan}
      className="pricing-card flex grow basis-80 flex-col gap-8 squircle"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={leave}
    >
      <div role="group" aria-label="Plan" className="relative grid grid-cols-2 rounded-card bg-grey-700 p-1 squircle">
        {/* The white square: its own two-column layer, so one column's width is exactly how far it slides. */}
        <span aria-hidden="true" className="pointer-events-none absolute inset-1 grid grid-cols-2">
          <span
            className={`pricing-switch-thumb bg-foreground squircle motion-safe:transition-transform motion-safe:duration-500 motion-safe:ease-plan ${
              plan === "enterprise" ? "translate-x-full" : "translate-x-0"
            }`}
          />
        </span>
        {PLAN_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={plan === key}
            onClick={() => {
              setPicked(true);
              setPlan(key);
            }}
            className={`pricing-switch-label pricing-switch-thumb relative min-h-11 cursor-pointer px-2 squircle motion-safe:transition-colors motion-safe:duration-300 ${
              plan === key ? "text-background" : "text-foreground"
            }`}
          >
            {names[key]}
          </button>
        ))}
      </div>
      <div className="grid grow">
        {PLAN_KEYS.map((key) => (
          <div
            key={key}
            data-plan-panel={key}
            inert={plan !== key}
            aria-hidden={plan !== key ? true : undefined}
            className="flex flex-col"
          >
            {panels[key]}
          </div>
        ))}
      </div>
    </div>
  );
}
