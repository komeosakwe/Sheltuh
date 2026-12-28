import Link from "next/link";
import type { ReactNode } from "react";
import { T } from "./admin-ui";

export interface Crumb {
  label: string;
  /** Absent for the current page (the last crumb). */
  href?: string;
}

/**
 * Where an admin page sits: "Admin / Events / Edit event", in Mono/S as the admin frames draw it. A
 * named nav landmark with an ordered list; the current page is the last item, marked
 * aria-current. The slashes are decorative. Each link is 24px tall (44px on a touch screen).
 */
export function AdminBreadcrumbs({ trail }: { trail: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className={`flex flex-wrap items-center gap-x-2 ${T.monoS} text-muted`}>
        {trail.map((crumb, index) => (
          <li key={`${crumb.label}-${index}`} className="flex items-center gap-x-2">
            {index > 0 && <span aria-hidden="true">/</span>}
            {crumb.href ? (
              <Link
                href={crumb.href}
                className="inline-flex min-h-4 items-center hover:text-foreground hover:underline hover:underline-offset-2 pointer-coarse:min-h-11"
              >
                {crumb.label}
              </Link>
            ) : (
              <span aria-current="page" className="inline-flex min-h-4 items-center pointer-coarse:min-h-11">
                {crumb.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/**
 * An admin page's title block ("Page title", every admin frame): a Mono/S line above (the
 * breadcrumbs, or the Overview's "Sheltüh · Admin"), the H1 (Heading/H1, 40/1.2 at -6%; 32 on
 * phones), an optional action at its right, as tall as the title (Events' "+ New event"), and a
 * line or two under it in Body/M, text/secondary; its parts 8px apart.
 */
export function AdminPageHeader({
  above,
  title,
  action,
  intro,
}: {
  above: ReactNode;
  title: string;
  action?: ReactNode;
  intro?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-2">
      {above}
      <div className="flex flex-wrap items-stretch justify-between gap-x-6 gap-y-3">
        <h1 className={`min-w-0 break-words ${T.h1}`}>{title}</h1>
        {action && <div className="flex items-stretch">{action}</div>}
      </div>
      {intro && <div className={`${T.bodyM} text-muted`}>{intro}</div>}
    </header>
  );
}

const WIDTH_CLASS = { narrow: "max-w-2xl", medium: "max-w-3xl", wide: "", editor: "" } as const;

/**
 * An admin sub-page (inside AdminFrame's panel, which gates it and holds the places): the title
 * block (AdminPageHeader, with the breadcrumbs), then the page's parts, each 40px below the last as
 * most frames space them (`spacing` 48 where the frame does: Events; 24 for sales), 32 on phones, as wide as the
 * panel unless `width` narrows it (a form).
 */
export default function AdminPage({
  crumbs,
  title,
  intro,
  action,
  width = "wide",
  spacing = 40,
  children,
}: {
  /** The trail above the current page; "Admin" first. The current page is added from `title`. */
  crumbs: Crumb[];
  title: string;
  /** One or two sentences: what this page is for and what its actions do. Left out where the page says it itself. */
  intro?: ReactNode;
  /** A button at the title's right (Events' New event). */
  action?: ReactNode;
  width?: keyof typeof WIDTH_CLASS;
  spacing?: 24 | 40 | 48;
  children: ReactNode;
}) {
  const gap = { 24: "gap-6", 40: "gap-8 md:gap-10", 48: "gap-8 md:gap-12" }[spacing];
  return (
    <div className={`flex flex-col ${gap}`}>
      <AdminPageHeader above={<AdminBreadcrumbs trail={[...crumbs, { label: title }]} />} title={title} intro={intro} action={action} />
      <div className={`flex min-w-0 flex-col ${gap} ${WIDTH_CLASS[width]}`.trim()}>{children}</div>
    </div>
  );
}
