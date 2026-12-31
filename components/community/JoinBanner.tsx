"use client";

import { ButtonLink } from "@/components/ui/Button";
import { ArrowRightIcon } from "@/components/home/icons";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { JOIN_TITLE } from "./community-content";

/**
 * The join banner at the foot of /community: an orange band (black on orange, 6.18:1; the same in Light and Dark)
 * with one line and one black action, beside it from 640px: "Join Sheltüh — free" (sign up) or, for members, "Find an
 * event". Never an orange button on orange.
 */
export default function JoinBanner({ className = "" }: { className?: string }) {
  const auth = useOptionalAuth();
  const signedIn = auth?.status === "signed-in";
  return (
    <section
      aria-labelledby="community-join"
      data-surface="signal"
      className={`flex flex-col items-start gap-6 rounded-card p-6 sm:flex-row sm:items-center sm:justify-between md:p-10 lg:p-12 ${className}`.trim()}
    >
      <h2 id="community-join" className="heading-section-l">
        {JOIN_TITLE}
      </h2>
      <ButtonLink href={signedIn ? "/events" : "/signup"} variant="solid" className="shrink-0">
        {signedIn ? "Find an event" : "Join Sheltüh — free"}
        <ArrowRightIcon className="size-4 shrink-0" />
      </ButtonLink>
    </section>
  );
}
