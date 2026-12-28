"use client";

import { useId, type ReactNode } from "react";
import { useModalDialog } from "@/components/ui/useModalDialog";
import { CloseIcon } from "./icons";

interface DrawerBase {
  open: boolean;
  /** Called once it has closed, however it was closed. */
  onClose: () => void;
  children: ReactNode;
}

/** A panel with its own heading (the Tickets drawer). */
interface TitledDrawer extends DrawerBase {
  side?: "right";
  title: string;
  subtitle?: ReactNode;
  /** The row of buttons at its foot, right-aligned (Cancel · Done). */
  footer?: ReactNode;
  /** False while its action runs: Escape, the scrim and the ✕ do nothing (as DashDialog's). */
  dismissible?: boolean;
  /** Asked before Escape, the scrim, the ✕ or a phone's back button closes it: false keeps it open. */
  mayClose?: () => boolean;
  /** `lg`: 880 wide, for two columns (a person in sales). */
  size?: "md" | "lg";
}

/** A bare panel whose content draws itself (the organiser nav drawer): name it with `label`. */
interface BareDrawer extends DrawerBase {
  side: "left";
  label: string;
  /** Data attribute for the panel (tests and styling hooks). */
  name?: string;
}

/**
 * The dashboard's drawers, as native modal `<dialog>`s (components/ui/useModalDialog.ts): focus
 * stays inside while open (Tab goes round), the page behind is inert and still, Escape and a press
 * on the scrim close it, and focus goes back to what opened it, sliding in from its side for people
 * who don't prefer reduced motion.
 *
 * - `side="right"` (the Tickets drawer, 499:21419): 520 wide (the whole screen on a phone), white,
 *   32px inside (24 on a phone), 16px between parts, over a 40% scrim: the title (Heading/H2) with
 *   a ✕, a Body/S text/secondary line, the content, then `footer`. Its content mounts only while it's open.
 * - `side="left"` (the dashboards' side panel below 1024px, DashSideNav): the expanded sidebar card of Latte's
 *   "07 · Sidebars" (807:31403), 264 wide, its black (the warm near-black in Dark), rounded 16, floating over a 50%
 *   scrim 16px under the site header, 16px above the window's foot and 16px in from its left (32 from 768px, the
 *   panel's own inset), so the page stays in view behind it; nothing of its own (the
 *   caller draws the card and its « button). It slides in and back out as the scrim fades (app/globals.css
 *   `.dash-nav-drawer`), and its content stays mounted so there's something to slide out; a closed dialog isn't
 *   shown, read or focusable.
 */
export default function DashDrawer(props: TitledDrawer | BareDrawer) {
  const { open, onClose, children } = props;
  const dismissible = props.side === "left" || props.dismissible !== false;
  const mayClose = props.side === "left" ? undefined : props.mayClose;
  const { ref, scrimProps, keyProps, close, closed } = useModalDialog(open, { dismissible, mayClose });
  const titleId = useId();
  const subtitleId = useId();

  if (props.side === "left") {
    return (
      <dialog
        ref={ref}
        aria-label={props.label}
        onClose={onClose}
        {...scrimProps}
        {...keyProps}
        data-surface="ink"
        data-dash-sidebar=""
        data-dash-drawer="left"
        {...(props.name ? { [`data-${props.name}`]: "" } : {})}
        className="dash-nav-drawer top-[calc(var(--header-h)+env(safe-area-inset-top)+1rem)] bottom-4 left-4 m-0 h-auto max-h-none w-66 max-w-[calc(100%-2rem)] overflow-y-auto overscroll-contain rounded-card p-0 md:left-8"
      >
        {children}
      </dialog>
    );
  }

  const { title, subtitle, footer, size = "md" } = props;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      onClose={closed(onClose)}
      {...scrimProps}
      {...keyProps}
      data-dash-drawer="right"
      className={`m-0 ml-auto h-dvh max-h-none max-w-full overflow-y-auto bg-card p-0 text-foreground backdrop:bg-ink/40 motion-safe:open:transition-transform motion-safe:open:duration-200 motion-safe:open:ease-out motion-safe:starting:open:translate-x-8 ${size === "lg" ? "w-220" : "w-130"}`}
    >
      {open && (
        <div className="flex min-h-full flex-col gap-4 p-6 md:p-8">
          <div className="flex items-start justify-between gap-4">
            <h2 id={titleId} className="heading-h2 min-w-0 break-words">
              {title}
            </h2>
            <button
              type="button"
              onClick={close}
              aria-label="Close"
              aria-disabled={dismissible ? undefined : true}
              className="-mr-2.5 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-foreground hover:bg-surface aria-disabled:cursor-not-allowed aria-disabled:text-disabled aria-disabled:hover:bg-transparent"
            >
              <CloseIcon />
            </button>
          </div>
          {subtitle && (
            <p id={subtitleId} className="body-s -mt-2 break-words text-muted">
              {subtitle}
            </p>
          )}
          <div className="flex flex-1 flex-col gap-4">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-3">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
