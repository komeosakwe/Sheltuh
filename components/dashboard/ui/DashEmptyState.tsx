import type { ComponentType, ReactNode } from "react";

/**
 * The dashboard's empty state (Latte's FINAL frames 807:11605 "Upcoming events", 807:11661 Events and 807:11685
 * Analytics): a surface/muted block (radius 16, 40px above and below, 24 at the sides), its icon centred in a 56px
 * white disc, then the title (Heading/H4, Bold 20) and one line (Body/S, text/secondary), centred, and an optional action
 * under them. `headingLevel` sets the title's level where it heads its own part of the page; otherwise it's a
 * paragraph. `compact` (the Overview's Upcoming events): 20px above and below, a 40px disc, the title 16px and the
 * parts closer together.
 */
export default function DashEmptyState({
  icon: Icon,
  title,
  children,
  action,
  headingLevel,
  name,
  compact = false,
}: {
  icon: ComponentType<{ className?: string }>;
  title: string;
  children: ReactNode;
  action?: ReactNode;
  headingLevel?: 2 | 3;
  /** Its `data-dash-empty` value, for tests. */
  name: string;
  compact?: boolean;
}) {
  const Title = headingLevel === 2 ? "h2" : headingLevel === 3 ? "h3" : "p";
  return (
    <div data-dash-empty={name} className={`flex flex-col items-center rounded-card bg-surface text-center ${compact ? "gap-3 px-4 py-5" : "gap-4 px-6 py-10"}`}>
      <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full bg-card text-foreground ${compact ? "size-10" : "size-14"}`}>
        <Icon className={compact ? "size-5" : undefined} />
      </span>
      <div className={`flex min-w-0 flex-col ${compact ? "gap-1" : "gap-4"}`}>
        <Title className={`break-words ${compact ? "dash-label font-bold" : "dash-h4"}`}>{title}</Title>
        <p className="dash-body-s break-words text-muted">{children}</p>
      </div>
      {action}
    </div>
  );
}
