/**
 * How Who's Going works, in the order access opens up, as the code does it
 * (lib/server/handlers/going.ts, WhosGoingProvider; docs/design/
 * mobile-redesign.md, Refinement 22 Oct 2026: moved here from the home's
 * band, so it's read where you'd act on it). Keep in step with /privacy.
 */
export const HOW_IT_WORKS_STEPS = [
  "Counts show once three people have added themselves.",
  "Names need a free profile and a verified email.",
  "Add yourself with a ticket, if you want.",
  "Then you can message others going.",
] as const;

/**
 * A native disclosure at the foot of the Who's Going panel: closed at first,
 * opened with the summary (Enter or Space, the browser's own behaviour), and
 * the page's focus ring on the summary. The summary's 44px target takes 36px of the panel (`-my-1`), so it sits
 * 16px under the line above it, as the panel's other lines do.
 */
export default function HowItWorks() {
  return (
    <details data-how-it-works="" className="group/how mt-2">
      <summary className="-my-1 inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-sm leading-5 font-semibold underline underline-offset-4 [&::-webkit-details-marker]:hidden">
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
        {HOW_IT_WORKS_STEPS.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </details>
  );
}
