/**
 * How Who's Going works, in the order access opens up, as the code does it
 * (lib/server/handlers/going.ts, WhosGoingProvider; docs/design/
 * mobile-redesign.md, Refinement 22 Oct 2026: moved here from the home's
 * band, so it's read where you'd act on it). Keep in step with /privacy.
 */
export const howItWorksSteps = (needsTicket = false): readonly string[] => [
  "Counts show once three people have added themselves.",
  "Names need a free profile and a verified email.",
  needsTicket
    ? "Add yourself with a ticket, if you want."
    : "Add yourself if you’re going. You don’t need a ticket to, so not everyone listed has one.",
  "Then you can message others going.",
];

/**
 * A native disclosure at the foot of the Who's Going panel: closed at first,
 * opened with the summary (Enter or Space, the browser's own behaviour), and
 * the page's focus ring on the summary.
 */
export default function HowItWorks({ needsTicket }: { /** The server's rule: GoingSummary.needsTicket. */ needsTicket?: boolean }) {
  return (
    <details data-how-it-works="" className="group/how mt-4">
      <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm leading-5 font-semibold underline underline-offset-4 [&::-webkit-details-marker]:hidden">
        How Who&rsquo;s Going works
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-4 shrink-0 motion-safe:transition-transform motion-safe:duration-150 group-open/how:rotate-180"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <ol className="mt-1 flex list-decimal flex-col gap-1 pl-5 text-sm leading-5 text-muted">
        {howItWorksSteps(needsTicket).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </details>
  );
}
