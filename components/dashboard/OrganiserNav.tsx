"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef } from "react";
import DashSideNav from "@/components/dashboard/ui/DashSideNav";
import { ariaCurrent, type DashNavItem } from "@/components/dashboard/ui/DashSidebar";
import ScrollHint from "@/components/ui/ScrollHint";
import { useAuth } from "@/lib/auth/AuthContext";
import { useSignOutEverywhere, type SignOutEverywhere } from "@/lib/auth/useSignOutEverywhere";
import { ORGANISER_NAV, organiserCurrent } from "@/lib/organiser-nav";
import { useOrganiserSidebarCollapsed } from "@/lib/organiser-sidebar-pref";
import { OrganiserSidebarHeader, OrganiserSidebarPlaces, type SidebarOrganiser } from "./OrganiserSidebarBody";

/** The landmark around the organiser's identity and places (the side panel). */
const ASIDE_LABEL = "Organiser account";
/** The places' nav, in the side panel, its drawer and the phone's tab row (only one is ever shown). */
const NAV_LABEL = "Organiser";

/** The « / » buttons' names: one name for what they show and hide, on every width. */
const SHOW_MENU = "Show organiser menu";
const HIDE_MENU = "Hide organiser menu";

type Organiser = SidebarOrganiser;

function useOrganiserNav(pathname: string) {
  const router = useRouter();
  const auth = useAuth();
  const items: DashNavItem[] = ORGANISER_NAV.map((link) => ({
    key: link.key,
    label: link.label,
    href: link.href,
    current: organiserCurrent(link, pathname),
  }));
  const goHome = () => router.push("/");
  return { items, auth, goHome };
}

/** OrganiserSidebarPlaces' Log out failure, from a useSignOutEverywhere. */
function failureOf(logOut: SignOutEverywhere) {
  return logOut.error ? { error: logOut.error, thisDeviceOnly: () => void logOut.signOutThisDevice() } : null;
}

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
 * The organiser's side panel from 768px (Latte's FINAL "Org / Sidebar · 1201" 807:16303), the same at every width
 * (components/dashboard/ui/DashSideNav.tsx): a 264px black card down the panel's left (the warm near-black in Dark),
 * 24px above and below and 16 at the sides: their initials tile, name and "Organiser · Naarm", « that collapses it,
 * the places (text only, the current one a full-width orange block with black words), and "Log out" in orange at the
 * foot.
 *
 * Collapsed (State=Collapsed: "a single menu button; click it to open, click « to close") it's only the black » at
 * the panel's top left, and the page takes the width; the choice is remembered in this browser
 * (lib/organiser-sidebar-pref.ts). Below 1024px it's always the », which opens the same card as a drawer over the
 * page; choosing a place there closes it and takes focus to the new page's heading. If Log out fails the desktop
 * card comes back out to say why; collapsing it again puts the failure away. Phones get the tab row (OrganiserTabs).
 */
export function OrganiserSidebar({ organiser, pathname }: { organiser: Organiser; pathname: string }) {
  const { items, auth, goHome } = useOrganiserNav(pathname);
  // Signs out everywhere; if that fails they're still signed in, and it says so under Log out.
  const logOut = useSignOutEverywhere(auth, goHome);
  // The drawer's: said under it, inside the drawer (the page behind a modal is inert).
  const drawerLogOut = useSignOutEverywhere(auth, goHome);
  const [tuckedIn, toggle] = useOrganiserSidebarCollapsed();
  const collapsed = tuckedIn && !logOut.error;
  const headingNext = useRef(false);

  useEffect(() => {
    if (!headingNext.current) return;
    headingNext.current = false;
    focusPageHeading();
  }, [pathname]);

  function onCollapsedChange(next: boolean) {
    // Shown open to say why Log out failed: « collapses it (whatever was chosen before) and puts the failure away.
    if (logOut.error) {
      logOut.dismiss();
      if (!tuckedIn) toggle();
      return;
    }
    if (next !== tuckedIn) toggle();
  }

  return (
    <DashSideNav
      name="organiser"
      placement="inside"
      asideLabel={ASIDE_LABEL}
      drawerLabel="Organiser menu"
      showLabel={SHOW_MENU}
      hideLabel={HIDE_MENU}
      collapsed={collapsed}
      onCollapsedChange={onCollapsedChange}
      head={(button) => <OrganiserSidebarHeader organiser={organiser} button={button} />}
    >
      {(closeDrawer) => {
        const places = closeDrawer ? drawerLogOut : logOut;
        return (
          <OrganiserSidebarPlaces
            navLabel={NAV_LABEL}
            items={items}
            onLogOut={places.signOut}
            logOutPending={places.pending}
            logOutFailure={failureOf(places)}
            onNavigate={
              closeDrawer
                ? () => {
                    headingNext.current = true;
                    closeDrawer();
                  }
                : undefined
            }
          />
        );
      }}
    </DashSideNav>
  );
}

/**
 * The organiser's places on a phone (below 768px): a row of links under the site header (dash-tab, 14px), 16px in, the
 * current one Bold in text/primary with a 2px underline and aria-current, the others text/secondary, and a 1px
 * border/subtle line under the row. A nav of links, not ARIA tabs. All six fit from 375px, spread across the screen
 * (the owner's pictures, 27 Dec 2026), then sit together at the left once there's room to spare. Narrower, or with
 * larger text (the breakpoints are in rem), the row scrolls sideways (no scrollbar) and starts scrolled to the current
 * place. Each link is 16px above and below its words (50px) and at least 44px wide.
 */
export function OrganiserTabs({ pathname }: { pathname: string }) {
  const { items } = useOrganiserNav(pathname);
  const listRef = useRef<HTMLUListElement>(null);
  const currentKey = items.find((item) => ariaCurrent(item.current) !== undefined)?.key;

  // Bring the current place into the row's view, 16px clear of its edge, sideways only (scrollIntoView could move the page too).
  useLayoutEffect(() => {
    const list = listRef.current;
    const link = currentKey ? list?.querySelector<HTMLElement>(`[data-organiser-tab="${currentKey}"]`) : null;
    if (!list || !link) return;
    const left = link.offsetLeft - list.offsetLeft;
    const right = left + link.offsetWidth;
    if (left < list.scrollLeft || right + 16 > list.scrollLeft + list.clientWidth) list.scrollLeft = Math.max(0, right - list.clientWidth + 16);
  }, [currentKey]);

  return (
    <nav aria-label={NAV_LABEL} data-organiser-tabs="" className="border-b border-surface-border bg-background md:hidden">
      <ScrollHint arrow={false}>
        <ul ref={listRef} className="no-scrollbar flex gap-5 overflow-x-auto px-4 min-[23.4375rem]:justify-between min-[23.4375rem]:gap-0 min-[28rem]:justify-start min-[28rem]:gap-4 sm:gap-6">
          {items.map((item) => {
            const current = ariaCurrent(item.current);
            return (
              <li key={item.key} className="flex shrink-0">
                <Link
                  href={item.href}
                  aria-current={current}
                  data-organiser-tab={item.key}
                  className={`dash-tab flex min-h-11 min-w-11 items-center justify-center border-b-2 py-4 whitespace-nowrap focus-visible:-outline-offset-2 hover:text-foreground ${
                    current ? "border-foreground text-foreground" : "border-transparent text-muted"
                  }`}
                >
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </ScrollHint>
    </nav>
  );
}
