import type { ComponentType, ReactNode } from "react";

/**
 * The dashboard's empty state (Latte's FINAL frames 807:11605 "Upcoming events", 807:11661 Events and 807:11685
 * Analytics): a surface/muted block (radius 16, 40px above and below, 24 at the sides), its icon centred in a 56px
 * white disc, then the title (Heading/H4, Bold 20) and one line (Body/S, text/secondary), centred, and an optional action
 * under them. `headingLevel` sets the title's level where it heads its own part of the page; otherwise it's a
 * paragraph.
 */
export default function DashEmptyState({
  icon: Icon,
  title,
  children,
  action,
  headingLevel,
  name,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  children: ReactNode;
  action?: ReactNode;
  headingLevel?: 2 | 3;
  /** Its `data-dash-empty` value, for tests. */
  name: string;
}) {
  const Title = headingLevel === 2 ? "h2" : headingLevel === 3 ? "h3" : "p";
  return (
    <div data-dash-empty={name} className="flex flex-col items-center gap-4 rounded-card bg-surface px-6 py-10 text-center">
      <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-full bg-card text-foreground">
        <Icon />
      </span>
      <Title className="dash-h4 break-words">{title}</Title>
      <p className="dash-body-s break-words text-muted">{children}</p>
      {action}
    </div>
  );
}
