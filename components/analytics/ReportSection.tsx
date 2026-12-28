import type { ReactNode } from "react";

/** A section of the analytics overview: a hairline (darker than the ones between rows), a Bold 20 heading, then its content. */
export default function ReportSection({
  title,
  titleId,
  action,
  children,
}: {
  title: string;
  /** Names the section by its title, making it a labelled region. */
  titleId: string;
  /** At the heading's right, or under it where there's no room. */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={titleId} className="border-t border-grey-500 pt-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-6">
        <h2 id={titleId} className="dash-h4">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}
