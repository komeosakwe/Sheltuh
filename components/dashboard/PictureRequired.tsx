"use client";

import Link from "next/link";
import OrganiserLogoField from "@/components/dashboard/OrganiserLogoField";
import { Page, PageHeader } from "@/components/ui/Section";
import type { OrganiserRecord } from "@/lib/api/types";
import { SUPPORT_EMAIL } from "@/lib/contact";

/**
 * What every dashboard page is for an approved organiser without a profile picture (OrganiserShell): the picture
 * field and nothing else, until there's one (owner, 25 Dec 2026: "it should be a must"). Saving one opens the page
 * they came for. Their live events and tickets carry on meanwhile, and the door scanner is never held back.
 */
export default function PictureRequired({
  organiser,
  onSaved,
}: {
  organiser: Pick<OrganiserRecord, "logoUrl">;
  onSaved: () => void;
}) {
  return (
    <Page padding="subNav">
      <div data-picture-required="" className="flex max-w-2xl flex-col gap-8">
        <PageHeader
          flush
          size="md"
          eyebrow="Organiser"
          title="Add your profile picture"
          intro="Add your logo, or a photo of you, to open your dashboard. Your live events and tickets aren’t affected."
        />
        <OrganiserLogoField organiser={organiser} onSaved={onSaved} />
        <p className="text-sm text-muted">
          Can’t add one?{" "}
          <Link
            href={`mailto:${SUPPORT_EMAIL}`}
            className="text-foreground underline underline-offset-4 hover:decoration-2"
          >
            Email {SUPPORT_EMAIL}
          </Link>
        </p>
      </div>
    </Page>
  );
}
