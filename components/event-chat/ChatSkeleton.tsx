/**
 * The chat while it loads (docs/design/event-chat.md §5.14, motion 06 D): a flat skeleton, static, no shimmer. The
 * head's shapes, then three of others' rows (a 32 square and a bubble) and two of yours, alternating from the foot,
 * all in `surface`. Decorative: the caller says "Loading the chat".
 */
export default function ChatSkeleton() {
  const rows: { mine: boolean; width: string; height: string }[] = [
    { mine: false, width: "w-45", height: "h-12" },
    { mine: true, width: "w-50", height: "h-12" },
    { mine: false, width: "w-55", height: "h-18" },
    { mine: true, width: "w-30", height: "h-12" },
    { mine: false, width: "w-35", height: "h-12" },
  ];
  return (
    <div aria-hidden="true" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-surface-border px-4 py-4 md:px-6">
        <span className="size-12 shrink-0 rounded-control bg-surface" />
        <span className="flex flex-col gap-2">
          <span className="h-5 w-40 rounded-control bg-surface" />
          <span className="h-4 w-56 max-w-full rounded-control bg-surface" />
        </span>
      </div>
      <div className="flex flex-1 flex-col justify-end gap-4 p-4 md:p-6">
        {rows.map((row, index) => (
          <div key={index} className={`flex items-end gap-2 ${row.mine ? "justify-end" : ""}`}>
            {!row.mine && <span className="size-8 shrink-0 rounded-control bg-surface" />}
            <span className={`${row.width} ${row.height} rounded-card bg-surface`} />
          </div>
        ))}
      </div>
    </div>
  );
}
