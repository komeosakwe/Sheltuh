import type { ComponentProps, ReactNode } from "react";
import { CARD_TITLE, FORM_HINT } from "./form-styles";

/**
 * A section card of the event editor, as the New event frames draw it (807:11955 "Card · Photo" and the rest): a 1px
 * border/subtle stroke, radius 16, 24 inside, 16 between its parts, no shadow, always open.
 */
const CARD = "rounded-card border border-surface-border bg-card p-6 flex flex-col gap-4";

/**
 * One decision per card. With a `title` it names itself (an h3 and an optional helper line, and `action` on
 * the right of the header from sm). `titled={false}` is the chrome only, for children that already render
 * their own fieldset and legend (seating, refunds, where tickets are sold): the legend is the title.
 * Extra props (id, tabIndex, role, aria-*) go on the section, as the venue card's focus target needs. A titled card is not a landmark (a region per card would crowd the landmarks list): only the venue's group, which is a focus target, is named.
 */
export default function EditorCard({
  title,
  titleId,
  helper,
  helperId,
  action,
  titled = true,
  className = "",
  children,
  ...rest
}: {
  title?: string;
  /** The h3's id (the section is labelled by it). */
  titleId?: string;
  helper?: ReactNode;
  /** The helper line's id, for a control it describes. */
  helperId?: string;
  action?: ReactNode;
  titled?: boolean;
  className?: string;
  children: ReactNode;
} & Omit<ComponentProps<"section">, "title" | "children" | "className">) {
  if (!titled || !title) {
    return (
      <section className={`${CARD} ${className}`.trim()} {...rest}>
        {children}
      </section>
    );
  }
  const headingId = titleId ?? `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section className={`${CARD} ${className}`.trim()} {...rest}>
      <header className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h3 id={headingId} className={CARD_TITLE}>
            {title}
          </h3>
          {helper && (
            <p id={helperId} className={FORM_HINT}>
              {helper}
            </p>
          )}
        </div>
        {action}
      </header>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}
