const HEART = "M12 20s-7-4.35-7-10a4 4 0 0 1 7-2.65A4 4 0 0 1 19 10c0 5.65-7 10-7 10Z";

/**
 * The save heart (decorative: the control around it carries the name). Filled when saved: the fill is its own path
 * under the outline, so `settle` can grow it inside the outline (`.heart-settle`, app/globals.css), as a saving tap
 * does (docs/design/motion.md, "Save"). The outline never moves.
 */
export default function HeartIcon({ filled, settle = false, className = "" }: { filled: boolean; settle?: boolean; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinejoin="round"
      className={className}
      data-filled={filled ? "" : undefined}
    >
      {filled && <path d={HEART} stroke="none" data-heart-fill="" className={settle ? "heart-settle" : undefined} />}
      <path d={HEART} fill="none" />
    </svg>
  );
}
