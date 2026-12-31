import { SAVED_GRID } from "@/components/ui/grids";

/**
 * /saved while it loads: a flat skeleton of the saved cards (SavedEventCard's photo, tag, title, place and its
 * footer row), nothing moving and no shimmer (docs/design/motion.md, "Waiting"). Hidden from screen readers: the
 * page's own status line (SavedPageContent) says it's loading, and what came of it.
 */
export default function SavedLoading() {
  return (
    <ul aria-hidden="true" aria-busy="true" data-saved-loading="" className={SAVED_GRID}>
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex flex-col gap-2 p-4">
          <div className="h-36 rounded-control bg-surface" />
          <div className="h-8 w-20 rounded-badge bg-surface" />
          <div className="h-8 w-full rounded-badge bg-surface" />
          <div className="h-4 w-40 max-w-full rounded-badge bg-surface" />
          <div className="min-h-10 w-24 rounded-badge bg-surface" />
        </li>
      ))}
    </ul>
  );
}
