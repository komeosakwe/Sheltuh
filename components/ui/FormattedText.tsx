import { Fragment, type ReactNode } from "react";
import { formatRuns, isFormatted, type TextRun } from "@/lib/formatted-text";

/**
 * Underlined text: a double line in the text's own colour. Every link on
 * Sheltüh is a single line (underline-offset-4 or -2, e.g.
 * components/organisers/VideoFacade.tsx; thicker on hover) and nothing else
 * uses the double line (tests/FormattedText.test.tsx checks), so underlined
 * words don't read as links. The toolbar's U button shows the same line
 * (components/dashboard/FormattingToolbar.tsx).
 */
export const UNDERLINE_CLASS = "underline decoration-double underline-offset-2";

function formatted(run: TextRun, key: number): ReactNode {
  let node: ReactNode = run.text;
  if (run.underline) node = <span className={UNDERLINE_CLASS}>{node}</span>;
  if (run.italic) node = <em>{node}</em>;
  if (run.bold) node = <strong>{node}</strong>;
  return <Fragment key={key}>{node}</Fragment>;
}

/**
 * An organiser's description or bio with its bold, italic and underline
 * (lib/formatted-text.ts), as React elements and text nodes only: the text is
 * never parsed as HTML. Text with nothing formatted is the original string, one
 * text node. Hook-free, so server components (EventDetailsView,
 * OrganiserProfileView) use it. The parent keeps the line breaks
 * (`whitespace-pre-line` or `-wrap`): a span never crosses one.
 */
export default function FormattedText({ text }: { text: string }): ReactNode {
  const runs = formatRuns(text);
  if (!runs.some(isFormatted)) return text;
  return runs.map((run, i) => (isFormatted(run) ? formatted(run, i) : <Fragment key={i}>{run.text}</Fragment>));
}
