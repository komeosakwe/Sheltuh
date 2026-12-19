"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import DashDrawer from "./DashDrawer";
import { ExpandIcon } from "./icons";

/** Tailwind's `lg`: from here the side panel can sit open beside the page. */
const WIDE_QUERY = "(min-width: 64rem)";

function subscribeWide(onChange: () => void) {
  if (typeof window.matchMedia !== "function") return () => {};
  const mql = window.matchMedia(WIDE_QUERY);
  mql.addEventListener("change", onChange);
  return () => mql.removeEventListener("change", onChange);
}
/** Wide when the browser can't say (jsdom): the desktop layout, as the server draws it. */
const wideSnapshot = () => typeof window.matchMedia !== "function" || window.matchMedia(WIDE_QUERY).matches;
const wideServerSnapshot = () => true;

/** True from 1024px (kept current as the window resizes); true on the server and wherever it can't be measured. */
export function useDashWide(): boolean {
  return useSyncExternalStore(subscribeWide, wideSnapshot, wideServerSnapshot);
}

/**
 * The dashboards' side panel (the organiser's and the admin console's), one component at every width from 768px,
 * in Latte's FINAL "07 · Sidebars" (807:31403): Org / Sidebar 807:16303 and Admin / Sidebar 807:16237, each with two
 * states and only two. Expanded: the 264px black card (the warm near-black in Dark) with `head` and « at its top
 * and `children` (the places, Log out) under it. Collapsed: "a single menu button", the black 48px ».
 *
 * - From 1024px the expanded card sits beside the page and « / » collapse and expand it there (`collapsed`, the
 *   caller's remembered choice). The card shrinks into the » (its width and clip animate together, the contents fade,
 *   the chevrons turn), and the page's column widens with it: one motion, no jump.
 * - Below 1024px there isn't room beside the page, so the panel shows only its » (the same black button), and » opens
 *   the same expanded card as a drawer: it slides in from the left over a scrim, floating 16px in from the window's
 *   edges, so the page stays in view behind it. Focus moves into it and goes round inside; Escape, «, the scrim or
 *   choosing a place closes it, and focus goes back to ». Widening the window past 1024px with it open puts it in
 *   place beside the page, expanded.
 * - Resizing across 1024px moves between the two in the same animation (the states are CSS, app/globals.css
 *   "The dashboards' side panel"), so the panel never jumps.
 * - Phones (below 768px) get the area's tab row instead (Latte's 390 frames: "tab row, no icon rail").
 *
 * The motion is off for people who prefer reduced motion, and until the page has settled after loading (so a
 * remembered collapsed panel doesn't animate shut on every page load). The collapsed card's contents are
 * `visibility: hidden` (not focusable, not read), so the only thing left in the tab order is the toggle.
 *
 * `placement`: "inside" the white panel (the organiser's: the » 24px in) or "beside" it (the admin console's: the »
 * at the panel's top left, 16px from the page). `name` sets `data-{name}-sidebar` on the panel and
 * `data-{name}-drawer` on the drawer.
 */
export default function DashSideNav({
  name,
  placement,
  asideLabel,
  drawerLabel,
  showLabel,
  hideLabel,
  collapsed,
  onCollapsedChange,
  head,
  children,
}: {
  name: string;
  placement: "inside" | "beside";
  /** The panel's landmark name (an `aside`); without one it's a plain `div`. */
  asideLabel?: string;
  /** The drawer's dialog name. */
  drawerLabel: string;
  showLabel: string;
  hideLabel: string;
  /** The desktop panel's state (the « / » choice); below 1024px it's always the ». */
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /**
   * The card's top row, left of its toggle: given the toggle (or, inline, a 48px spacer where the shared toggle
   * sits over it), so the drawer's own « is in the same place.
   */
  head: (toggle: ReactNode) => ReactNode;
  /** The places and Log out; `onNavigate` is set in the drawer (a place chosen closes it). */
  children: (onNavigate?: () => void) => ReactNode;
}) {
  const wide = useDashWide();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLElement & HTMLDivElement>(null);
  const expandRef = useRef(onCollapsedChange);
  useEffect(() => {
    expandRef.current = onCollapsedChange;
  });

  // Motion only once the page has settled: two frames after mounting, so the first paint (and a remembered state
  // read just after it) never animates.
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => rootRef.current?.setAttribute("data-motion", ""));
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);

  // The drawer open and the window widened past 1024px: the panel takes its place beside the page, expanded.
  useEffect(() => {
    if (!open || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia(WIDE_QUERY);
    const onChange = () => {
      if (!mql.matches) return;
      setOpen(false);
      expandRef.current(false);
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [open]);

  const shownOpen = wide ? !collapsed : open;
  const toggle = (
    <button
      type="button"
      onClick={() => (wide ? onCollapsedChange(!collapsed) : setOpen(true))}
      aria-expanded={shownOpen}
      aria-haspopup={wide ? undefined : "dialog"}
      aria-label={shownOpen ? hideLabel : showLabel}
      title={shownOpen ? hideLabel : showLabel}
      data-dash-side-toggle=""
      {...{ [`data-${name}-sidebar-toggle`]: "" }}
    >
      <ExpandIcon className="size-6" />
    </button>
  );
  const spacer = <span aria-hidden="true" className="size-12 shrink-0" />;
  const Root = asideLabel ? "aside" : "div";

  return (
    <>
      <Root
        ref={rootRef}
        aria-label={asideLabel}
        data-dash-side={placement}
        data-collapsed={collapsed ? "" : undefined}
        {...{ [`data-${name}-sidebar`]: "" }}
      >
        <div data-surface="ink" data-dash-sidebar="" data-dash-side-card="">
          <div data-dash-side-content="" className="flex w-full flex-1 flex-col gap-8 px-4 py-6">
            {head(spacer)}
            {children()}
          </div>
        </div>
        {toggle}
      </Root>
      <DashDrawer open={open} onClose={() => setOpen(false)} side="left" label={drawerLabel} name={`${name}-drawer`}>
        <div data-dash-drawer-body="" className="flex min-h-full w-full flex-col gap-8 px-4 py-6">
          {head(
            <button
              type="button"
              aria-label={hideLabel}
              title={hideLabel}
              onClick={() => setOpen(false)}
              data-dash-drawer-close=""
              className="border-control flex size-12 shrink-0 items-center justify-center rounded-control border-foreground text-foreground hover:bg-paper/10 focus-visible:bg-paper/10 motion-safe:transition-colors motion-safe:duration-200 motion-safe:ease-out"
            >
              <ExpandIcon className="size-6 rotate-180" />
            </button>,
          )}
          {children(() => setOpen(false))}
        </div>
      </DashDrawer>
    </>
  );
}
