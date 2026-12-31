"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { isApiConfigured } from "@/lib/api/client";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { useOrganiser } from "@/lib/auth/useOrganiser";
import { ADD_LOGO_HREF } from "@/lib/organiser-profile";

/** Looks up the viewer's own organiser: only mounted for a signed-in visitor. */
function OwnLogoLink({ organiserId, fallback }: { organiserId: string; fallback: ReactNode }) {
  const { organiser } = useOrganiser();
  if (!organiser || organiser.organiserId !== organiserId || organiser.status !== "approved" || organiser.logoUrl) {
    return fallback;
  }
  return (
    <Link
      href={ADD_LOGO_HREF}
      data-add-logo=""
      // The logo's own sizes (OrganiserLogo `profile`), filled with the page colour so the cover doesn't show through its
      // dashed edge. Its focus ring is drawn inside it, where it shows whatever the cover (`!`: over the global offset).
      className="flex size-20 items-center justify-center rounded-dot border border-dashed border-foreground bg-background px-2 text-center text-sm font-semibold underline underline-offset-4 focus-visible:-outline-offset-4! md:size-32 xl:size-40"
    >
      Add logo
    </Link>
  );
}

/**
 * "Add logo" where the logo would be, on the organiser's own public profile
 * and only while they have none. Anyone else (and the organiser until we know
 * it's them), signed out, or in the demo (no accounts, no request) gets the
 * `fallback`, the same size, so nothing moves.
 */
export default function OwnLogoPrompt({ organiserId, fallback }: { organiserId: string; fallback: ReactNode }) {
  const auth = useOptionalAuth();
  if (!isApiConfigured || auth?.status !== "signed-in") return fallback;
  return <OwnLogoLink organiserId={organiserId} fallback={fallback} />;
}
