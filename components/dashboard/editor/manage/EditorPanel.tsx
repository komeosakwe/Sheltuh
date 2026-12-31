"use client";

import type { ReactNode } from "react";
import { CloseIcon } from "@/components/dashboard/ui/icons";
import { Button, type ButtonVariant } from "@/components/ui/Button";
import { useModalDialog } from "@/components/ui/useModalDialog";

/**
 * One of the Manage event page's editors (the date, the venue, the tickets, the refunds, the cover,
 * publishing), opened by its row: a panel from the right, as the dashboard's drawers are
 * (components/dashboard/ui/DashDrawer.tsx: 520 wide, the whole screen on a phone, 32px inside, 24 on
 * a phone), a native modal `<dialog>` (components/ui/useModalDialog.ts: focus stays inside, the
 * page behind is inert, Escape, the ✕, Back to event and a press on the scrim close it, and focus goes back
 * to the row that opened it).
 *
 * Unlike DashDrawer, its content stays mounted while it's closed (the closed dialog hides it), as
 * the old step panels did: its fields belong to the editor's one form, so what was typed, a photo
 * picked or a clip on its way up stay put, a save sends them, and a save that finds a problem in
 * one can open it and focus the field. Its id is `panel-{name}` (what its row's aria-controls points at),
 * and `data-editor-panel` its name (how the editor finds the panel a field is in).
 */
export default function EditorPanel({
  name,
  open,
  onClose,
  title,
  subtitle,
  doneVariant = "solid",
  done = true,
  children,
}: {
  name: string;
  open: boolean;
  /** Called once it has closed, however it was closed. */
  onClose: () => void;
  title: string;
  subtitle?: ReactNode;
  /** Back to event's look: "outline" where the panel has a main action of its own (Promo codes' New code), so there's one at a time. */
  doneVariant?: ButtonVariant;
  /** False: no Back to event bar, for a panel whose own buttons act (publishing); the ✕ and Escape still close it. */
  done?: boolean;
  children: ReactNode;
}) {
  const { ref, scrimProps, keyProps, close } = useModalDialog(open);
  const id = `panel-${name}`;
  const titleId = `${id}-title`;
  const subtitleId = `${id}-subtitle`;
  return (
    <dialog
      ref={ref}
      id={id}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      // Its own close only: a dialog inside it (the venue's Check the pin, on a phone) closing reaches this
      // handler through React's tree, and must not close the panel too.
      onClose={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      {...scrimProps}
      {...keyProps}
      data-editor-panel={name}
      // scroll-pb-24: a control focused (or scrolled to) near the bottom stops above the sticky Back to event bar, not under it
      // (WCAG 2.4.11), as a refusal focused under the Publish panel's checklist on a phone.
      className="m-0 ml-auto h-dvh max-h-none w-130 max-w-full scroll-pb-24 overflow-y-auto bg-card p-0 text-foreground backdrop:bg-ink/40 motion-safe:open:transition-transform motion-safe:open:duration-200 motion-safe:open:ease-out motion-safe:starting:open:translate-x-8"
    >
      <div className="flex min-h-full flex-col gap-4 p-6 md:p-8">
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="heading-h3 min-w-0 break-words outline-offset-2">
            {title}
          </h2>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="-mr-2.5 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-foreground hover:bg-surface"
          >
            <CloseIcon />
          </button>
        </div>
        {subtitle && (
          <p id={subtitleId} className="body-s -mt-2 break-words text-muted">
            {subtitle}
          </p>
        )}
        <div className="flex flex-1 flex-col gap-6">{children}</div>
        {done && (
          <div className="sticky bottom-0 -mx-6 -mb-6 flex items-center justify-end gap-3 border-t border-surface-border bg-card px-6 py-4 md:-mx-8 md:-mb-8 md:px-8">
            <Button variant={doneVariant} onClick={close} className="min-h-11 shrink-0 px-6">
              Back to event
            </Button>
          </div>
        )}
      </div>
    </dialog>
  );
}
