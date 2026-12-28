import Link from "next/link";
import { ChevronRightIcon } from "@/components/home/icons";

export interface AccountLink {
  href: string;
  label: string;
  /** A short line under the label. */
  note?: string;
}

/** The events row: Your events (organisers), Organise events (the way to apply), or none while it isn't known. */
export type AccountEventsRow = "events" | "apply" | null;

export const EVENTS_ROWS: Record<Exclude<AccountEventsRow, null>, AccountLink> = {
  events: { href: "/dashboard", label: "Your events" },
  apply: { href: "/organisers/apply", label: "Organise events" },
};

/**
 * A Settings section's rows of links: Body/S Strong over an optional regular 12/16 line, and a
 * right-facing chevron, since each row goes to a page. A labelled nav, each row one link, at least
 * 44px tall, divided by 1px border/subtle. The rows carry their own padding, so they sit closer to
 * the section's title and, at its foot, to its edge (the negative margins).
 */
export default function AccountLinks({ label, links }: { label: string; links: AccountLink[] }) {
  return (
    <nav aria-label={label} className="-mt-1 last:-mb-3">
      <ul className="flex flex-col">
        {links.map((link) => (
          <li key={link.href} className="border-b border-surface-border last:border-b-0">
            <Link
              href={link.href}
              className="group/row flex min-h-11 items-center justify-between gap-4 py-2"
            >
              <span className="flex min-w-0 flex-col">
                <span className="body-s font-semibold group-hover/row:underline group-hover/row:underline-offset-4">
                  {link.label}
                </span>
                {link.note && <span className="text-xs leading-4 text-muted">{link.note}</span>}
              </span>
              {/* The glyph, not its box, meets the line's end. */}
              <ChevronRightIcon className="-mr-1.5 size-5 shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
