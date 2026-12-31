import Link from "next/link";
import type { Crumb } from "@/lib/event-breadcrumb";

/**
 * An event page's breadcrumb (lib/event-breadcrumb.ts: Home › Live music › the event), the way back to its
 * category's page and home, in the back link's type (14/20, the links semibold and underlined). Each link is a
 * 44px target; the last crumb is this page, plain text with `aria-current`. The separators are decorative.
 * Long names wrap.
 */
export default function EventBreadcrumb({ crumbs, className = "" }: { crumbs: readonly Crumb[]; className?: string }) {
  return (
    <nav aria-label="Breadcrumb" data-event-breadcrumb="" className={className}>
      <ol className="flex flex-wrap items-center gap-x-2 text-sm leading-5">
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={crumb.href} className="flex min-w-0 items-center gap-x-2">
              {last ? (
                <span aria-current="page" className="py-3 break-words text-muted">
                  {crumb.name}
                </span>
              ) : (
                <>
                  <Link
                    href={crumb.href}
                    className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4 hover:decoration-2"
                  >
                    {crumb.name}
                  </Link>
                  <span aria-hidden="true" className="text-muted">
                    ›
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
