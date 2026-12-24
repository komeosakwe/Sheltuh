"use client";

import Link from "next/link";
import { useHostPlan } from "@/lib/auth/useHostPlan";
import { PRO_HREF } from "./pro-copy";

/**
 * For a host who isn't approved (suspended, or applying again) and has paid
 * for Pro: the way to their plan, so a subscription can always be cancelled.
 * Nothing for anyone else.
 */
export default function PlanPointer({ className = "" }: { className?: string }) {
  const { plan } = useHostPlan();
  if (!plan?.billing.canManage) return null;
  // Only what can still charge them is something to cancel.
  const canCancel = ["active", "payment_failed", "incomplete"].includes(plan.subscription?.state ?? "");
  return (
    <p data-plan-pointer="" className={`text-sm ${className}`.trim()}>
      {canCancel ? "You can still see and cancel your Pro subscription." : "You can still see your Pro plan and invoices."}{" "}
      <Link href={PRO_HREF} className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 hover:decoration-2">
        Your plan
      </Link>
    </p>
  );
}
