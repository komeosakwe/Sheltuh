import type { ReactNode } from "react";
import type { EventCategory } from "@/lib/types";

/**
 * A tag's tint: an event category's own, `free`, `neutral` (states such
 * as "Sold out"), or `soon` (the "🔥 Tomorrow" tag: components/ui/SoonTag.tsx).
 * Any other value (a category this build doesn't know) takes the neutral tint.
 */
export type TagTone = EventCategory | "free" | "neutral" | "soon" | (string & {});

/**
 * A tag (the rules' Tags & chips board, "Tags look"): it labels, it never
 * taps. A soft tint per category from globals.css (`[data-tag]`, swapped in
 * Dark and inside ink), radius 8, Label/Tag, 24px tall, 8px each side. No
 * outline and no hover, so it never looks like a button; it's plain text to
 * a screen reader. `wrap` is the organiser profile's chips only
 * (docs/design/organiser-profile.md §5.6): 10px each side, and it wraps onto
 * more lines rather than truncating when the text is large.
 */
export default function CategoryTag({
  tone,
  children,
  wrap = false,
  className = "",
}: {
  tone: TagTone;
  children: ReactNode;
  wrap?: boolean;
  className?: string;
}) {
  if (wrap) {
    // 24px on one line, and taller when large text makes it wrap: never cut short.
    return (
      <span
        data-tag={tone}
        className={`label-tag inline-flex min-h-6 max-w-full items-center rounded-badge px-2.5 py-1 break-words whitespace-normal ${className}`.trim()}
      >
        <span className="min-w-0">{children}</span>
      </span>
    );
  }
  return (
    <span
      data-tag={tone}
      className={`label-tag inline-flex h-6 max-w-full items-center rounded-badge px-2 whitespace-nowrap ${className}`.trim()}
    >
      <span className="truncate">{children}</span>
    </span>
  );
}
