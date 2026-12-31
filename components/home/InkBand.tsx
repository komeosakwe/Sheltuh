/** The band's words, as the owner's chosen option has them (the motion options board, S5 B). */
const SCENES = "MUSIC ART FASHION CULTURE";

/** Each line starts further left, so the words never line up down the band (the brand's cropped repetition). */
const LINE_SHIFTS = ["-translate-x-10", "-translate-x-28", "-translate-x-44"] as const;

/**
 * An ink band at a section break on a marketing page (the owner's pick, 31 Dec 2026; docs/design/motion.md,
 * "Bands"): its words in white Bootzy, oversized and cropped by the band's edges, on black. Static: it never
 * scrolls or moves (no marquee). Decorative, so hidden from screen readers: the page says it all in words already.
 * Marketing pages only (the home, For organisers), never checkout, forms or dashboards.
 */
export default function InkBand({ className = "" }: { className?: string }) {
  const line = `${SCENES} `.repeat(4);
  return (
    <div aria-hidden="true" data-ink-band="" className={`overflow-hidden bg-ink py-3 text-paper select-none ${className}`.trim()}>
      {LINE_SHIFTS.map((shift) => (
        <p key={shift} className={`display-l lg:display-xl leading-none whitespace-nowrap ${shift}`}>
          {line}
        </p>
      ))}
    </div>
  );
}
