"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ComponentType } from "react";
import DashDrawer from "@/components/dashboard/ui/DashDrawer";
import { ariaCurrent, type DashNavItem } from "@/components/dashboard/ui/DashSidebar";
import {
  CalendarIcon,
  ChartIcon,
  CollapseIcon,
  ExpandIcon,
  GridIcon,
  LogOutIcon,
  StoreIcon,
  WalletIcon,
} from "@/components/dashboard/ui/icons";
import { useAuth } from "@/lib/auth/AuthContext";
import { useSignOutEverywhere, type SignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { ORGANISER_NAV, organiserCurrent, type OrganiserNavIcon } from "@/lib/organiser-nav";
import { useOrganiserSidebarCollapsed } from "@/lib/organiser-sidebar-pref";
import OrganiserAvatar from "./OrganiserAvatar";
import {
  CURRENT_FORCED_COLORS,
  OrganiserSidebarHeader,
  OrganiserSidebarPlaces,
  SIDEBAR_TOGGLE_CLASS,
  type SidebarOrganiser,
} from "./OrganiserSidebarBody";

const ICONS: Record<OrganiserNavIcon, ComponentType<{ className?: string }>> = {
  grid: GridIcon,
  calendar: CalendarIcon,
  chart: ChartIcon,
  wallet: WalletIcon,
  store: StoreIcon,
};

/** The landmark around the organiser's identity and places (the sidebar, or the rail). */
const ASIDE_LABEL = "Organiser account";
/** The places' nav, in the sidebar, the rail and the drawer (only one is ever shown). */
const NAV_LABEL = "Organiser";

type Organiser = SidebarOrganiser;

function useOrganiserNav(pathname: string) {
  const router = useRouter();
  const auth = useAuth();
  const items: (DashNavItem & { icon: OrganiserNavIcon })[] = ORGANISER_NAV.map((link) => ({
    key: link.key,
    label: link.label,
    href: link.href,
    icon: link.icon,
    current: organiserCurrent(link, pathname),
  }));
  const goHome = () => router.push("/");
  return { items, auth, goHome };
}

/** OrganiserSidebarPlaces' Log out failure, from a useSignOutEverywhere. */
function failureOf(logOut: SignOutEverywhere) {
  return logOut.error ? { error: logOut.error, thisDeviceOnly: () => void logOut.signOutThisDevice() } : null;
}

/**
 * The collapsed sidebar's » on the panel: a black 48px square (radius 8) with white chevrons, black in both themes, with
 * a 1.5px edge in the text colour so it has a boundary on Dark's black panel too (on Light's white it's black on black).
 */
const COLLAPSED_TOGGLE_CLASS =
  "border-control flex size-12 shrink-0 items-center justify-center rounded-control border-foreground bg-ink text-paper hover:bg-ink/80 motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/** The desktop sidebar's « / » and the phone drawer: one name for what they show and hide. */
const MENU_LABEL = "Organiser menu";

/**
 * The organiser's desktop sidebar (Latte's FINAL "Org / Sidebar" 807:16303, from 1024px): a 264px black column (black
 * in both themes) down the panel's left, 24px above and 16 at the sides: their initials tile, name and "Organiser",
 * the « that collapses it, the places (the current one a full-width orange block), and "Log out" in orange at the
 * foot. Collapsed it's only a black » button at the panel's top left, and the page takes the width; the choice is
 * remembered in this browser (lib/organiser-sidebar-pref.ts). The toggle is one button throughout (named "Organiser
 * menu", with aria-expanded, its tooltip "Hide organiser menu" / "Show organiser menu" as the phone's), so focus stays
 * on it; it controls the places and Log out, which stay mounted (hidden) while collapsed. If Log out fails it comes
 * back out, to say why; collapsing it again puts the failure away.
 */
export function OrganiserSidebar({ organiser, pathname }: { organiser: Organiser; pathname: string }) {
  const { items, auth, goHome } = useOrganiserNav(pathname);
  // Signs out everywhere; if that fails they're still signed in, and it says so under Log out.
  const logOut = useSignOutEverywhere(auth, goHome);
  const [tuckedIn, toggle] = useOrganiserSidebarCollapsed();
  const collapsed = tuckedIn && !logOut.error;
  const id = useId();
  function onToggle() {
    // Shown open to say why Log out failed: « collapses it (whatever was chosen before) and puts the failure away.
    if (logOut.error) {
      logOut.dismiss();
      if (!tuckedIn) toggle();
      return;
    }
    toggle();
  }
  return (
    <aside
      data-surface={collapsed ? undefined : "ink"}
      data-organiser-sidebar=""
      data-collapsed={collapsed ? "" : undefined}
      aria-label={ASIDE_LABEL}
      className={`hidden shrink-0 flex-col lg:flex ${collapsed ? "pt-6 pl-4" : "w-66 gap-14 px-4 pt-6 pb-6"}`}
    >
      <OrganiserSidebarHeader
        organiser={collapsed ? null : organiser}
        button={
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={!collapsed}
            aria-controls={id}
            aria-label={MENU_LABEL}
            title={collapsed ? "Show organiser menu" : "Hide organiser menu"}
            data-organiser-sidebar-toggle=""
            className={collapsed ? COLLAPSED_TOGGLE_CLASS : SIDEBAR_TOGGLE_CLASS}
          >
            {collapsed ? <ExpandIcon className="size-5" /> : <CollapseIcon className="size-5" />}
          </button>
        }
      />
      <div id={id} hidden={collapsed} data-organiser-sidebar-places="" className="flex w-full flex-1 flex-col">
        <OrganiserSidebarPlaces
          navLabel={NAV_LABEL}
          items={items}
          onLogOut={logOut.signOut}
          logOutPending={logOut.pending}
          logOutFailure={failureOf(logOut)}
        />
      </div>
    </aside>
  );
}

/** The » / « buttons: 48 × 48, radius 8, the icon centred, filled #1f1f1f (surface on ink) under the pointer or focus. */
const RAIL_BUTTON =
  "inline-flex size-[48px] shrink-0 items-center justify-center rounded-control text-foreground hover:bg-surface focus-visible:bg-surface motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/**
 * A rail place (and Log out): its icon over its short label (Label/Tag), 56px wide and at least
 * 56px tall. The rail's sizes are in px, not rem, so larger text grows the labels (which wrap) but
 * not the rail itself, which would otherwise take a phone's width from the page. Under the pointer or keyboard focus it fills #333 (border/subtle on ink); the current
 * place fills #1f1f1f with the orange dot, so the two never look alike, and is outlined in forced colours (which drop
 * both the fill and the dot).
 */
function railItemClass(current: boolean) {
  return `relative flex min-h-[56px] w-[56px] flex-col items-center justify-center gap-[2px] rounded-control px-0 py-[6px] text-center text-foreground motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out ${
    current ? `bg-surface ${CURRENT_FORCED_COLORS}` : "hover:bg-surface-border focus-visible:bg-surface-border"
  }`;
}

/** The label under a rail icon: Label/Tag, wrapping (never cut) if larger text makes it wider than the rail. */
const RAIL_LABEL = "label-tag max-w-full break-words";

/** After a place is chosen in the drawer: focus the new page's h1 once it's there (up to 3s), so a keyboard or screen-reader user starts at the page. */
function focusPageHeading() {
  const started = performance.now();
  const tryFocus = () => {
    const heading = document.querySelector<HTMLElement>("[data-organiser-main] h1");
    if (heading) {
      if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
      heading.focus();
      return;
    }
    if (performance.now() - started < 3000) window.setTimeout(tryFocus, 100);
  };
  tryFocus();
}

/**
 * The organiser's tablet and phone navigation (Latte's "Org / Sidebar · Collapsed" 495:19097 and
 * "Nav expanded" 495:22558 / 495:22467, below 1024px): a 64px black rail down the panel's left
 * with their 40px mark, » (opens the full sidebar as a drawer), a divider, each place as its icon
 * over a short visible label (Latte draws icons alone; the labels say what they are without a
 * hover, which touch screens don't have), and Log out at the foot. The current place is filled,
 * has a 6px orange dot at its left, and says aria-current. The drawer (264px, from the left over a
 * 50% scrim) is the desktop sidebar's contents with « at its top right: focus moves into it and
 * goes round inside, Escape, «, the scrim or choosing a place closes it; focus goes back to », or
 * to the new page's heading when a place was chosen.
 */
export function OrganiserRail({ organiser, pathname }: { organiser: Organiser; pathname: string }) {
  const { items, auth, goHome } = useOrganiserNav(pathname);
  // The rail's Log out: too narrow to say why it failed, so the page's sign-out notice does
  // (components/auth/SignOutNotice.tsx), once, staying put (inert) while the drawer is open.
  const railLogOut = useSignOutEverywhere(auth, goHome, { notice: true });
  // The drawer's: said under it, inside the drawer (the page behind a modal is inert).
  const drawerLogOut = useSignOutEverywhere(auth, goHome);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const headingNext = useRef(false);

  useEffect(() => {
    if (!headingNext.current) return;
    headingNext.current = false;
    focusPageHeading();
  }, [pathname]);

  function chose() {
    headingNext.current = true;
    setOpen(false);
  }

  // The drawer is the rail's sibling, not inside it: were the window widened past 1024px while it's
  // open, a modal inside the hidden rail would vanish and leave the page inert.
  return (
    <>
      <aside
        data-surface="ink"
        data-organiser-rail=""
        aria-label={ASIDE_LABEL}
        className="flex w-[64px] shrink-0 flex-col items-center gap-[8px] px-[4px] py-[24px] lg:hidden"
      >
        <OrganiserAvatar name={organiser.displayName} logoUrl={organiser.logoUrl} size="rail" />
        <button
          type="button"
          aria-label="Show organiser menu"
          aria-haspopup="dialog"
          aria-expanded={open}
          title="Show organiser menu"
          onClick={() => setOpen(true)}
          data-organiser-expand=""
          className={RAIL_BUTTON}
        >
          <ExpandIcon />
        </button>
        <span aria-hidden="true" className="h-px w-[32px] shrink-0 bg-surface-border" />
        <nav aria-label={NAV_LABEL}>
          <ul className="flex flex-col gap-[8px]">
            {items.map((item) => {
              const Icon = ICONS[item.icon];
              const current = ariaCurrent(item.current);
              return (
                <li key={item.key} className="flex">
                  <Link
                    href={item.href}
                    aria-current={current}
                    data-organiser-rail-item={item.key}
                    className={railItemClass(current !== undefined)}
                  >
                    <Icon />
                    <span className={RAIL_LABEL}>{item.label}</span>
                    {current && (
                      <span aria-hidden="true" className="absolute top-[18px] left-[2px] size-[6px] rounded-full bg-signal" />
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div aria-hidden="true" className="flex-1" />
        {/* While it works the label stays (a longer one would grow the button): it dims, and the status says so. */}
        <button
          type="button"
          onClick={railLogOut.signOut}
          aria-disabled={railLogOut.pending || undefined}
          className={`${railItemClass(false)} aria-disabled:opacity-60`}
        >
          <LogOutIcon />
          <span className={RAIL_LABEL}>Log out</span>
        </button>
        <span role="status" className="sr-only">
          {railLogOut.pending ? "Logging out…" : ""}
        </span>
      </aside>
      <DashDrawer open={open} onClose={close} side="left" label={MENU_LABEL} name="organiser-drawer">
        <div className="flex min-h-full w-66 flex-col gap-14 px-4 pt-6 pb-6">
          <OrganiserSidebarHeader
            organiser={organiser}
            button={
              <button
                type="button"
                aria-label="Hide organiser menu"
                title="Hide organiser menu"
                onClick={close}
                data-organiser-collapse=""
                className={SIDEBAR_TOGGLE_CLASS}
              >
                <CollapseIcon className="size-5" />
              </button>
            }
          />
          <OrganiserSidebarPlaces
            navLabel={NAV_LABEL}
            items={items}
            onLogOut={drawerLogOut.signOut}
            logOutPending={drawerLogOut.pending}
            logOutFailure={failureOf(drawerLogOut)}
            onNavigate={chose}
          />
        </div>
      </DashDrawer>
    </>
  );
}
