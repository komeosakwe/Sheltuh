import Link from "next/link";
import type { ReactNode } from "react";

/**
 * The site's one back link's look (docs/design/mobile-redesign.md §3.2):
 * Instrument Sans 14/20 semibold, underlined, 44px tall to tap.
 */
export const backLinkClass =
  "group/back inline-flex min-h-11 w-fit items-center gap-1 self-start text-sm leading-5 font-semibold underline underline-offset-4";

/**
 * The organiser profile's (the owner's drawing, Dec 2026): underlined only under the pointer or the keyboard. It sits
 * between the header and the cover, so its focus ring is drawn inside it (`!`: over the global ring's offset).
 */
const plainBackLinkClass = backLinkClass.replace(
  "underline underline-offset-4",
  "underline-offset-4 hover:underline focus-visible:underline focus-visible:-outline-offset-2!",
);

/** "← Back" above a page's content; the arrow is decorative, so the name is the words alone. */
export default function BackLink({
  href,
  children,
  plain = false,
}: {
  href: string;
  children: ReactNode;
  /** No underline until it's pointed at or focused (the organiser profile). */
  plain?: boolean;
}) {
  return (
    <Link href={href} className={plain ? plainBackLinkClass : backLinkClass}>
      <span
        aria-hidden="true"
        className="motion-safe:transition-transform motion-safe:duration-150 motion-safe:group-hover/back:-translate-x-0.5"
      >
        &larr;
      </span>{" "}
      {children}
    </Link>
  );
}
