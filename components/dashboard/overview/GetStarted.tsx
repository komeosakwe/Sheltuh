import Link from "next/link";
import { useId, type ReactNode } from "react";
import { ButtonLink } from "@/components/ui/Button";
import { CheckIcon } from "@/components/dashboard/ui/icons";
import type { OrganiserRecord } from "@/lib/api/types";
import { organiserProfileComplete } from "@/lib/organiser-dashboard";
import { NEW_EVENT_HREF } from "@/lib/organiser-nav";

/** The dashboard's public profile editor (the sidebar's Settings). */
export const PROFILE_HREF = "/dashboard/profile";
/** Payouts, where they connect Stripe (their bank account). */
export const PAYOUTS_HREF = "/dashboard/payouts";

/** A step's text link ("Add bank account →"): underlined Body/S Medium, 24px tall (44 on a touch screen). */
const STEP_LINK =
  "dash-body-s inline-flex min-h-6 shrink-0 items-center gap-1 self-start font-medium text-foreground underline underline-offset-2 hover:decoration-2 sm:self-center pointer-coarse:min-h-11";

interface Step {
  key: string;
  title: string;
  done: boolean;
  text: string;
  action?: ReactNode;
}

/** A step's mark (24px): a black disc with a white check when it's done, an empty 1.5px ring when it isn't. */
function StepMark({ done }: { done: boolean }) {
  return done ? (
    <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground text-background">
      <CheckIcon className="size-4" />
    </span>
  ) : (
    <span aria-hidden="true" className="border-control size-6 shrink-0 rounded-full border-foreground" />
  );
}

/**
 * The Overview's get-started steps (Latte's FINAL frame 807:11605): a card of three rows, each with its mark, its
 * name (text/secondary once it's done) and a line, and its action at the right (under the words on a phone). Only what's already on record decides a
 * step: their profile (a logo, a bio and a link: organiserProfileComplete), whether they have any event (`hasEvents`)
 * and payouts (`payoutsEnabled`, as the Payouts page reads it). Each row says whether it's done in words too. Shown
 * to a new organiser, one with no event yet (OverviewContent).
 */
export default function GetStarted({ organiser, hasEvents }: { organiser: OrganiserRecord; hasEvents: boolean }) {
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
        : organiser.logoUrl
          ? "Add a short bio and a link, so buyers know who you are."
          : // Without a picture, the banner above says it's needed to publish (ProfilePictureBanner): not said twice here.
            "Add your logo, a short bio and a link, so buyers know who you are.",
      action: profileDone ? undefined : (
        <Link href={PROFILE_HREF} className={STEP_LINK}>
          Edit profile<span aria-hidden="true">→</span>
        </Link>
      ),
    },
    {
      key: "event",
      title: "Create your first event",
      done: hasEvents,
      text: hasEvents ? "Done — your events are in Events." : "Build your event page, add tickets, then submit it for review.",
      action: hasEvents ? undefined : (
        <ButtonLink href={NEW_EVENT_HREF} variant="signal" className="dash-label h-12 w-40 shrink-0 self-start px-4 sm:self-center">
          Create event
        </ButtonLink>
      ),
    },
    {
      key: "payouts",
      title: "Connect payouts",
      done: payoutsDone,
      text: payoutsDone ? "Done — ticket sales are paid to your bank account." : "Add your bank account so we can pay you after each event.",
      action: payoutsDone ? undefined : (
        <Link href={PAYOUTS_HREF} className={STEP_LINK}>
          Add bank account<span aria-hidden="true">→</span>
        </Link>
      ),
    },
  ];

  return (
    <section aria-labelledby={titleId} data-get-started="" className="overflow-clip rounded-card border border-surface-border bg-card">
      <h2 id={titleId} className="sr-only">
        Get set up
      </h2>
      {/* role="list": Safari drops a list's semantics once its bullets are styled away. */}
      <ol role="list" className="flex flex-col divide-y divide-surface-border">
        {steps.map((step) => (
          <li
            key={step.key}
            data-get-started-step={step.key}
            data-done={step.done ? "" : undefined}
            className="flex items-start gap-4 p-4 sm:items-center sm:p-6"
          >
            <StepMark done={step.done} />
            <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
              <div className="flex min-w-0 flex-col gap-2">
                <p className={`dash-body-s font-medium break-words ${step.done ? "text-muted" : "text-foreground"}`}>
                  {step.title}
                  <span className="sr-only">{step.done ? " (done)" : " (to do)"}</span>
                </p>
                <p className="dash-body-s break-words text-muted">{step.text}</p>
              </div>
              {step.action}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
