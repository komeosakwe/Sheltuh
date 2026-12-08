import Link from "next/link";
import { useId, type ReactNode } from "react";
import { DashButtonLink } from "@/components/dashboard/ui/DashButton";
import { CheckIcon } from "@/components/dashboard/ui/icons";
import type { OrganiserRecord } from "@/lib/api/types";
import { organiserProfileComplete } from "@/lib/organiser-dashboard";
import { NEW_EVENT_HREF } from "@/lib/organiser-nav";

/** The dashboard's public profile editor. */
export const PROFILE_HREF = "/dashboard/profile";
/** Payouts, where they connect Stripe (their bank account). */
export const PAYOUTS_HREF = "/dashboard/payouts";

/** A step's text link ("Add bank account →"): underlined Label/Tag, 24px tall (44 on a touch screen). */
const STEP_LINK =
  "label-tag inline-flex min-h-6 shrink-0 items-center gap-1 self-start text-foreground underline underline-offset-2 hover:text-muted sm:self-center pointer-coarse:min-h-11";

interface Step {
  key: string;
  title: string;
  done: boolean;
  text: string;
  action?: ReactNode;
}

/** A step's mark: a black disc with a white check when it's done, an empty ring when it isn't. */
function StepMark({ done }: { done: boolean }) {
  return done ? (
    <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
      <CheckIcon className="size-3.5" />
    </span>
  ) : (
    <span aria-hidden="true" className="border-control size-5 shrink-0 rounded-full border-foreground" />
  );
}

/**
 * A new organiser's three steps (Latte's FINAL frame 807:11605): a card of rows, each with its mark, its name and a
 * line, and its action at the right (under the words on a phone). Only what's on the organiser's own record decides
 * a step: their profile (organiserProfileComplete), their first event (none yet: this is shown only to an organiser
 * who has never created one, isNewOrganiserOverview; it also says the first paid one is checked before it goes live),
 * and payouts (`payoutsEnabled`, as the Payouts page reads it). Each row says whether it's done in words too.
 */
export default function GetStarted({ organiser }: { organiser: OrganiserRecord }) {
  const titleId = useId();
  const profileDone = organiserProfileComplete(organiser);
  const payoutsDone = organiser.payoutsEnabled === true;
  const steps: Step[] = [
    {
      key: "profile",
      title: "Organiser profile",
      done: profileDone,
      text: profileDone
        ? "Done — buyers see your name, logo and links."
        : "Add your logo, a bio and your links, so buyers know who’s behind your events.",
      action: profileDone ? undefined : (
        <Link href={PROFILE_HREF} className={STEP_LINK}>
          Edit profile<span aria-hidden="true">→</span>
        </Link>
      ),
    },
    {
      key: "event",
      title: "Create your first event",
      done: false,
      // What only this step can say (the welcome after joining doesn't repeat it for a new organiser).
      text: "Build your event page and add tickets, then publish it. Your first paid event is checked by Sheltüh before it goes live.",
      action: (
        <DashButtonLink href={NEW_EVENT_HREF} variant="primary" className="shrink-0 self-start sm:self-center pointer-coarse:min-h-11">
          Create event
        </DashButtonLink>
      ),
    },
    {
      key: "payouts",
      title: "Connect payouts",
      done: payoutsDone,
      text: payoutsDone ? "Done — ticket sales are paid into your bank account." : "Add your bank account so we can pay you for ticket sales.",
      action: payoutsDone ? undefined : (
        <Link href={PAYOUTS_HREF} className={STEP_LINK}>
          Add bank account<span aria-hidden="true">→</span>
        </Link>
      ),
    },
  ];

  return (
    <section aria-labelledby={titleId} data-get-started="" className="rounded-card border border-surface-border bg-card">
      <h2 id={titleId} className="sr-only">
        Get started
      </h2>
      {/* role="list": Safari drops a list's semantics once its bullets are styled away. */}
      <ol role="list" className="flex flex-col divide-y divide-surface-border">
        {steps.map((step) => (
          <li
            key={step.key}
            data-get-started-step={step.key}
            data-done={step.done ? "" : undefined}
            className="flex items-start gap-4 px-4 py-5 sm:items-center sm:px-6"
          >
            <StepMark done={step.done} />
            <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="body-s font-medium break-words text-foreground">
                  {step.title}
                  <span className="sr-only">{step.done ? " (done)" : " (to do)"}</span>
                </p>
                <p className="body-s break-words text-muted">{step.text}</p>
              </div>
              {step.action}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
