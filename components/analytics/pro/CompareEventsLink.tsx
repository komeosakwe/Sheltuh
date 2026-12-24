"use client";

import Link from "next/link";
import ProNote from "@/components/pro/ProNote";
import { COMPARE_HREF } from "@/components/pro/pro-copy";
import { useHostPlan } from "@/lib/auth/useHostPlan";
import { COMPARE_EVENTS } from "@/lib/api/types";
import { backLinkClass } from "../shared";

interface Props {
  /** How many of their events have their tickets sold here. */
  comparable: number;
}

/** The overview's way to put events side by side: for a host with Pro and enough events, otherwise nothing. */
export default function CompareEventsLink({ comparable }: Props) {
  const { plan } = useHostPlan();
  if (plan?.plan !== "pro" || comparable < COMPARE_EVENTS.min) return null;
  return (
    <Link href={COMPARE_HREF} className={`${backLinkClass} -mt-2 mb-4`}>
      Compare events side by side
    </Link>
  );
}

/** One line about it under the table, for a host who could buy Pro. */
export function CompareEventsNote({ comparable }: Props) {
  const { plan } = useHostPlan();
  if (!plan?.billing.available || plan.plan === "pro" || comparable < COMPARE_EVENTS.min) return null;
  return (
    <div className="mt-4">
      <ProNote priceCents={plan.billing.priceCents}>Compare your events side by side</ProNote>
    </div>
  );
}
