import Link from "next/link";
import type { ReactNode } from "react";
import SignOutFailed from "@/components/auth/SignOutFailed";
import { ariaCurrent, type DashNavItem } from "@/components/dashboard/ui/DashSidebar";
import type { OrganiserRecord } from "@/lib/api/types";
import OrganiserAvatar from "./OrganiserAvatar";

/**
 * The line under the organiser's name, as the FINAL frame draws it. Organisers have no city on file: Naarm is the
 * platform's own home (Melbourne · Naarm, as the home page's badge says), the same for every organiser until they do.
 */
export const ORGANISER_META = "Organiser · Naarm";

export type SidebarOrganiser = Pick<OrganiserRecord, "displayName" | "logoUrl">;

/** Hover and keyboard focus on the black sidebar: a faint white fill (focus also has the global ring). */
const QUIET_HOVER = "hover:bg-paper/10 focus-visible:bg-paper/10";
const ROW =
  "dash-label flex min-h-12 w-full items-center rounded-control px-4 py-2 motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/**
 * The current place in forced colours (Windows High Contrast), which drop the fill that marks it: a 2px outline in the
 * text colour. Focus keeps its own ring, further out.
 */
export const CURRENT_FORCED_COLORS = "forced-colors:outline forced-colors:outline-2";

/** The « button on the black sidebar: 48 × 48, radius 8, a white 1.5px outline, the chevrons centred. */
export const SIDEBAR_TOGGLE_CLASS = `border-control flex size-12 shrink-0 items-center justify-center rounded-control border-foreground text-foreground ${QUIET_HOVER} motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out`;

/**
 * The top of the organiser's sidebar (Latte's FINAL "Org / Sidebar · 1201" 807:16303): their 48px orange initials
 * tile (or logo), their name (Medium 16, up to two lines, then …) over "Organiser" in mono, and `button` at the right
 * (« to collapse it, or to close the drawer). With no name yet (their record still loading) the tile is bare orange.
 * `organiser` null: only the button (the collapsed sidebar), at the same place in the tree, so keyboard focus stays on
 * it when it's pressed.
 */
export function OrganiserSidebarHeader({ organiser, button }: { organiser: SidebarOrganiser | null; button: ReactNode }) {
  return (
    <div className={organiser ? "flex w-full items-start gap-4" : "flex"}>
      {organiser && <OrganiserAvatar name={organiser.displayName} logoUrl={organiser.logoUrl} size="tile" />}
      {organiser && (
        <div className="flex min-w-0 flex-1 flex-col">
          {organiser.displayName && (
            <>
              <p className="dash-label line-clamp-2 break-words text-foreground">{organiser.displayName}</p>
              <p className="dash-mono-s break-words text-foreground">{ORGANISER_META}</p>
            </>
          )}
        </div>
      )}
      {button}
    </div>
  );
}

/**
 * The sidebar's places and Log out: each place a 48px row (Medium 16, radius 8, no bullet, no icon), the current one
 * a full-width orange block with black words and aria-current (outlined in forced colours); "Log out" in orange at
 * the foot, and while it works a status says so. If Log out fails (still signed in), why is said under it, with
 * "Sign out of this device only".
 */
export function OrganiserSidebarPlaces({
  navLabel,
  items,
  onNavigate,
  onLogOut,
  logOutPending,
  logOutFailure,
}: {
  navLabel: string;
  items: DashNavItem[];
  /** Called when a place is chosen (the drawer closes). */
  onNavigate?: () => void;
  onLogOut: () => void;
  logOutPending: boolean;
  logOutFailure: { error: string; thisDeviceOnly: () => void } | null;
}) {
  return (
    <div className="flex w-full flex-1 flex-col gap-2">
      <nav aria-label={navLabel} className="w-full">
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            const current = ariaCurrent(item.current);
            return (
              <li key={item.key}>
                <Link
                  href={item.href}
                  aria-current={current}
                  onClick={onNavigate}
                  data-organiser-nav={item.key}
                  className={`${ROW} ${current ? `bg-signal text-signal-foreground ${CURRENT_FORCED_COLORS}` : `text-foreground ${QUIET_HOVER}`}`}
                >
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div aria-hidden="true" className="min-h-6 flex-1" />
      <button
        type="button"
        onClick={onLogOut}
        aria-disabled={logOutPending || undefined}
        data-organiser-log-out=""
        className={`${ROW} text-left text-signal ${QUIET_HOVER} aria-disabled:opacity-60`}
      >
        {logOutPending ? "Logging out…" : "Log out"}
      </button>
      {/* A plain polite live region rather than role=status, so a page's own status (an Orders count, say) stays the
          only status in the page's landmarks. */}
      <span aria-live="polite" className="sr-only">
        {logOutPending ? "Logging out…" : ""}
      </span>
      {logOutFailure && (
        <SignOutFailed
          error={logOutFailure.error}
          onThisDeviceOnly={logOutFailure.thisDeviceOnly}
          className="w-full px-4"
          actionClassName={`label-button flex min-h-12 w-full items-center rounded-control text-left text-foreground underline underline-offset-2 ${QUIET_HOVER}`}
        />
      )}
    </div>
  );
}
