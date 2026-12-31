"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { OrganiserCtaLocation } from "@/lib/analytics";
import { ORGANISERS_APPLY_HREF } from "@/lib/organiser-nav";
import { reportOrganiserCtaClick } from "@/lib/organiser-tracking";

/**
 * "Create your event" on the For organisers page: a link to the application, which reports the press first
 * (organiser_cta_click, with which button: lib/organiser-tracking.ts). An approved organiser who follows it is sent on
 * to their dashboard by the application page itself (OpeningDashboard).
 */
export default function OrganiserCtaLink({
  location,
  className,
  children,
}: {
  location: OrganiserCtaLocation;
  className: string;
  children: ReactNode;
}) {
  return (
    <Link href={ORGANISERS_APPLY_HREF} className={className} onClick={() => reportOrganiserCtaClick(location)}>
      {children}
    </Link>
  );
}
