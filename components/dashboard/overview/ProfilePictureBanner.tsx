import Link from "next/link";
import { useId } from "react";
import { UserIcon } from "@/components/dashboard/ui/icons";
import type { OrganiserRecord } from "@/lib/api/types";
import { ADD_LOGO_HREF } from "@/lib/organiser-profile";

/**
 * The Overview's prompt for an organiser without a profile picture (their logo): from December 2026 one is needed
 * to publish an event or send one for review (the API refuses with `logo_required`, lib/server/logo-refusal.ts).
 * Organisers from before that keep their dashboard and their live events; this tells them before their next publish.
 * A titled region (not an alert: nothing just went wrong), in the Overview error card's style with the text colour's
 * edge, and its one action, to the profile's picture field. Nothing once they have one.
 */
export default function ProfilePictureBanner({ organiser }: { organiser: Pick<OrganiserRecord, "logoUrl"> }) {
  const titleId = useId();
  if (organiser.logoUrl) return null;
  return (
    <section
      aria-labelledby={titleId}
      data-profile-picture-banner=""
      className="border-control flex flex-col gap-4 rounded-card border-foreground bg-card p-6 sm:flex-row sm:items-center"
    >
      <UserIcon className="size-6 shrink-0 text-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 id={titleId} className="dash-body-s font-medium break-words text-foreground">
          Add a profile picture
        </h2>
        <p className="dash-body-s break-words text-muted">
          Your logo, or a photo of you. You need one before you can publish an event or send one for review. Your
          live events aren’t affected.
        </p>
      </div>
      <Link
        href={ADD_LOGO_HREF}
        className="dash-body-s inline-flex min-h-11 shrink-0 items-center gap-1 self-start font-medium text-foreground underline underline-offset-2 hover:decoration-2 sm:self-center"
      >
        Add profile picture<span aria-hidden="true">→</span>
      </Link>
    </section>
  );
}
