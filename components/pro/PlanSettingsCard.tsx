"use client";

import { DashButtonLink } from "@/components/dashboard/ui/DashButton";
import StatusPill from "@/components/dashboard/ui/StatusPill";
import { hasPlanToShow, useHostPlan } from "@/lib/auth/useHostPlan";
import { describePlan, PRO_HREF } from "./pro-copy";

/** Settings' "Your plan" card: only for a host with something to see on /dashboard/pro. */
export default function PlanSettingsCard({ className }: { className: string }) {
  const { plan } = useHostPlan();
  if (!hasPlanToShow(plan)) return null;
  const view = describePlan(plan, null);
  return (
    <section className={className} aria-labelledby="settings-plan-title" data-plan-settings="">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="settings-plan-title" className="dash-h4 break-words">
          Your plan
        </h2>
        <StatusPill tone={view.tone}>{view.pill}</StatusPill>
      </div>
      <p className="dash-body-s text-muted">{view.headline}.</p>
      <DashButtonLink href={PRO_HREF} variant="outline" className="min-h-11 self-start">
        See your plan
      </DashButtonLink>
    </section>
  );
}
