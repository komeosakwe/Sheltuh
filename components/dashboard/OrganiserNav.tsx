"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import DashDrawer from "@/components/dashboard/ui/DashDrawer";
import { ariaCurrent, type DashNavItem } from "@/components/dashboard/ui/DashSidebar";
import {
  CalendarIcon,
  ChartIcon,
  CollapseIcon,
  ExpandIcon,
  GridIcon,
  LogOutIcon,
  SettingsIcon,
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
  settings: SettingsIcon,
};

/** The landmark around the organiser's identity and places (the sidebar, or the rail). */
const ASIDE_LABEL = "Organiser account";
/** The places' nav, in the sidebar, the rail, the drawer and the phone's tab row (only one is ever shown). */
const NAV_LABEL = "Organiser";

/** The « / » buttons' names: one name for what they show and hide, on every width. */
const SHOW_MENU = "Show organiser menu";
const HIDE_MENU = "Hide organiser menu";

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
 * The collapsed sidebar's » (Latte's FINAL "Org / Sidebar · 1201" 807:16303, State=Collapsed: "a single menu
 * button"): the sidebar's own black (the warm near-black in Dark) as a 48px square, radius 8, white chevrons and
 * no edge, as the frame draws it.
 */
const COLLAPSED_TOGGLE_CLASS =
  "flex size-12 shrink-0 items-center justify-center rounded-control bg-[var(--sidebar)] text-paper hover:bg-signal hover:text-ink motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/**
 * The organiser's desktop sidebar (Latte's FINAL "Org / Sidebar · 1201" 807:16303, from 1024px): a 264px black card
 * down the panel's left (the warm near-black in Dark, as the account sidebar), 24px above and below and 16 at the
 * sides: their initials tile, name and "Organiser · Naarm", « that collapses it, the places (text only, the current
 * one a full-width orange block with black words), and "Log out" in orange at the foot.
 *
 * Collapsed (State=Collapsed: "a single menu button; click it to open, click « to close") it's only the black »
 * at the panel's top left, and the page takes the width; the choice is remembered in this browser
 * (lib/organiser-sidebar-pref.ts). The toggle is one button throughout (aria-expanded, named for what it does), so
 * focus stays on it; the places and Log out stay mounted (hidden) while collapsed. If Log out fails it comes back
 * out to say why; collapsing it again puts the failure away.
 */
export function OrganiserSidebar({ organiser, pathname }: { organiser: Organiser; pathname: string }) {
  const { items, auth, goHome } = useOrganiserNav(pathname);
  // Signs out everywhere; if that fails they're still signed in, and it says so under Log out.
  const logOut = useSignOutEverywhere(auth, goHome);
  const [tuckedIn, toggle] = useOrganiserSidebarCollapsed();
  const collapsed = tuckedIn && !logOut.error;
  const placesId = useId();
  function onToggle() {
    // Shown open to say why Log out failed: « collapses it (whatever was chosen before) and puts the failure away.
    if (logOut.error) {
      logOut.dismiss();
      if (!tuckedIn) toggle();
      return;
    }
    toggle();
  }
  const button = (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={!collapsed}
      aria-controls={placesId}
      aria-label={collapsed ? SHOW_MENU : HIDE_MENU}
      title={collapsed ? SHOW_MENU : HIDE_MENU}
      data-organiser-sidebar-toggle=""
      className={collapsed ? COLLAPSED_TOGGLE_CLASS : SIDEBAR_TOGGLE_CLASS}
    >
      {collapsed ? <ExpandIcon className="size-6" /> : <CollapseIcon className="size-6" />}
    </button>
  );
  return (
    <aside
      data-surface={collapsed ? undefined : "ink"}
      data-organiser-sidebar=""
      data-collapsed={collapsed ? "" : undefined}
      aria-label={ASIDE_LABEL}
      className={`hidden shrink-0 flex-col lg:flex ${collapsed ? "pt-6 pl-6" : "w-66 gap-8 rounded-card px-4 py-6"}`}
    >
      <OrganiserSidebarHeader organiser={collapsed ? null : organiser} button={button} />
      <div id={placesId} hidden={collapsed} className="flex w-full flex-1 flex-col">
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

/** The rail's » buttons: 48 × 48, radius 8, the icon centred, filled #1f1f1f (surface on ink) under the pointer or focus. */
const RAIL_BUTTON =
  "size-[48px] shrink-0 items-center justify-center rounded-control text-foreground hover:bg-surface focus-visible:bg-surface motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out";

/**
 * A rail place (and Log out): its icon over its short label (Label/Tag), 56px wide and at least
 * 56px tall. The rail's sizes are in px, not rem, so larger text grows the labels (which wrap) but
 * not the rail itself. Under the pointer or keyboard focus it fills #333 (border/subtle on ink); the
 * current place is filled orange with black words, as the sidebar's current row is, and outlined in
 * forced colours (which drop the fill).
 */
function railItemClass(current: boolean) {
  return `relative flex min-h-[56px] w-[56px] flex-col items-center justify-center gap-[2px] rounded-control px-0 py-[6px] text-center motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out ${
    current ? `bg-signal text-signal-foreground ${CURRENT_FORCED_COLORS}` : "text-foreground hover:bg-surface-border focus-visible:bg-surface-border"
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
 * The organiser's tablet navigation (768–1023px): a 64px black rail down the
 * panel's left with their 40px mark, », a divider, each place as its icon over a short visible label, and Log out
 * at the foot. The current place is filled orange and says aria-current.
 *
 * » opens the full sidebar as a drawer (264px, from the left over a 50% scrim): focus moves into it and goes round
 * inside; Escape, «, the scrim or choosing a place closes it; focus goes back to », or to the new page's heading
 * when a place was chosen. Phones get the tab row
 * (OrganiserTabs), as the 390 frames draw it ("tab row, no icon rail").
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
        className="hidden w-[64px] shrink-0 flex-col items-center gap-[8px] px-[4px] py-[24px] md:flex lg:hidden"
      >
        <OrganiserAvatar name={organiser.displayName} logoUrl={organiser.logoUrl} size="rail" />
        <button
          type="button"
          aria-label={SHOW_MENU}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={SHOW_MENU}
          onClick={() => setOpen(true)}
          data-organiser-expand=""
          className={`inline-flex ${RAIL_BUTTON}`}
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
      <DashDrawer open={open} onClose={close} side="left" label="Organiser menu" name="organiser-drawer">
        <div data-organiser-drawer-body="" className="flex min-h-full w-66 flex-col gap-8 px-4 py-6">
          <OrganiserSidebarHeader
            organiser={organiser}
            button={
              <button
                type="button"
                aria-label={HIDE_MENU}
                title={HIDE_MENU}
                onClick={close}
                data-organiser-collapse=""
                className={SIDEBAR_TOGGLE_CLASS}
              >
                <CollapseIcon className="size-6" />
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

/**
 * The organiser's places on a phone (below 768px; Latte's FINAL 390 frames 807:11772 and 807:11867, "Organiser
 * tabs"): a row of links under the site header, Body/S Strong (Medium 14), 24px apart and 16px in, the current one in
 * text/primary with a 2px underline and aria-current, the others text/secondary, and a 1px border/subtle line under
 * the row. A nav of links, not ARIA tabs. It scrolls sideways (no scrollbar) and starts scrolled to the current
 * place, as the Payouts frame draws it. Each link is 16px above and below its words (50px).
 */
export function OrganiserTabs({ pathname }: { pathname: string }) {
  const { items } = useOrganiserNav(pathname);
  const listRef = useRef<HTMLUListElement>(null);
  const currentKey = items.find((item) => ariaCurrent(item.current) !== undefined)?.key;

  // Bring the current place into the row's view, sideways only (scrollIntoView could move the page too).
  useLayoutEffect(() => {
    const list = listRef.current;
    const link = currentKey ? list?.querySelector<HTMLElement>(`[data-organiser-tab="${currentKey}"]`) : null;
    if (!list || !link) return;
    const left = link.offsetLeft - list.offsetLeft;
    const right = left + link.offsetWidth;
    if (left < list.scrollLeft || right > list.scrollLeft + list.clientWidth) list.scrollLeft = Math.max(0, right - list.clientWidth + 16);
  }, [currentKey]);

  return (
    <nav aria-label={NAV_LABEL} data-organiser-tabs="" className="border-b border-surface-border bg-background md:hidden">
      <ul ref={listRef} className="no-scrollbar flex gap-6 overflow-x-auto px-4">
        {items.map((item) => {
          const current = ariaCurrent(item.current);
          return (
            <li key={item.key} className="flex shrink-0">
              <Link
                href={item.href}
                aria-current={current}
                data-organiser-tab={item.key}
                className={`dash-body-s flex min-h-11 items-center border-b-2 py-4 font-medium whitespace-nowrap focus-visible:-outline-offset-2 hover:text-foreground ${
                  current ? "border-foreground text-foreground" : "border-transparent text-muted"
                }`}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
