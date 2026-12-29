import type { ReactNode } from "react";
import { TONE_TAG, type DashTone } from "./tones";

/** The pill's tones: the soft ones (./tones.ts), white (a delta on an orange or tinted card) and black (Owner). */
export type StatusPillTone = DashTone | "white" | "black";

/**
 * "Dash / Status pill" (Latte's dashboard Components 465:7337, as the FINAL frames draw it): 24px tall, px 8,
 * radius 8, Label/Tag,
 * in a soft tone (Live, Sold out, Draft, Scheduled, Processing, ↑ 15%…), white, or black. The
 * word carries the state, never the colour alone. It stays on one line unless its row is narrower than it
 * (very large text on a phone): then it wraps inside its row rather than running out of it. `srText` replaces what's read where the
 * visible words are a symbol ("↑ 15%" is read "Up 15% on the week before").
 *
 * `size="sm"` (the event cards): 20px tall, px 6, Regular, so it sits quietly beside a title.
 */
export default function StatusPill({
  tone = "grey",
  size = "md",
  srText,
  className = "",
  children,
}: {
  tone?: StatusPillTone;
  size?: "md" | "sm";
  srText?: string;
  className?: string;
  children: ReactNode;
}) {
  // Grey (Draft, Ended, Free) is surface/muted with text/secondary in both themes, as FINAL 807:11451 / 816:38087 draw it.
  const fill =
    tone === "white" ? "bg-card text-foreground" : tone === "black" ? "bg-foreground text-background" : tone === "grey" ? "bg-surface text-muted" : "";
  const tag = tone === "white" || tone === "black" || tone === "grey" ? undefined : TONE_TAG[tone];
  return (
    <span
      data-status-pill={tone}
      data-tag={tag}
      className={`dash-tag inline-flex max-w-full shrink-0 items-center rounded-badge break-words ${size === "sm" ? "min-h-5 px-1.5 py-0.5 font-normal" : "min-h-6 px-2 py-[3px]"} ${fill} ${className}`
        .replace(/\s+/g, " ")
        .trim()}
    >
      {srText ? (
        <>
          <span aria-hidden="true">{children}</span>
          <span className="sr-only">{srText}</span>
        </>
      ) : (
        children
      )}
    </span>
  );
}
