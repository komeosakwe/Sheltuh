import { SAVED_GRID } from "@/components/ui/grids";

/**
 * /saved while it loads: a flat skeleton of the saved cards (SavedEventCard's photo, tag, title and place), nothing
 * moving and no shimmer (docs/design/motion.md, "Waiting"), as My tickets has (TicketsLoading). `text` is said once,
 * for screen readers, in place of the shapes.
 */
export default function SavedLoading({ text = "Loading your saved events…" }: { text?: string }) {
  return (
    <div aria-busy="true" className="flex flex-col gap-4">
      <p role="status" className="sr-only">
        {text}
      </p>
      <ul aria-hidden="true" data-saved-loading="" className={SAVED_GRID}>
        {[0, 1, 2].map((i) => (
          <li key={i} className="flex flex-col gap-2 p-4">
            <div className="h-36 rounded-control bg-surface" />
            <div className="h-8 w-20 rounded-badge bg-surface" />
            <div className="h-8 w-full rounded-badge bg-surface" />
            <div className="h-4 w-40 max-w-full rounded-badge bg-surface" />
          </li>
        ))}
      </ul>
    </div>
  );
}
