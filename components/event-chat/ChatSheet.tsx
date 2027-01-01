"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { CloseIcon } from "./ChatIcons";
import { CHAT_ICON_BUTTON_CLASS, CHAT_SHEET_CLASS } from "./shared";

/**
 * One of the chat's sheets (docs/design/event-chat.md §5.2, §5.8): a native modal `<dialog>` (focus stays inside,
 * Escape closes it), a bottom sheet below 640 and centred from 640. Its title (an h2, `step` changes swap it) takes
 * focus when it opens and whenever the step changes. `onClose` runs however it closes; the caller puts focus back.
 * `onDismiss`: Escape and the Close button ask it instead of closing (to confirm first); it closes the sheet itself
 * (by setting `open` false) when it's time.
 */
export default function ChatSheet({
  open,
  title,
  titleId,
  step,
  onClose,
  children,
  footer,
  onDismiss,
}: {
  open: boolean;
  title: ReactNode;
  titleId: string;
  /** Changes when the content swaps (a confirm, then done): the new title takes focus. */
  step?: string;
  onClose: () => void;
  children?: ReactNode;
  /** Pinned under the content (the join sheet's button). */
  footer?: ReactNode;
  /** Escape and Close ask this instead of closing. */
  onDismiss?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (open) titleRef.current?.focus();
  }, [open, step]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => {
        if (!onDismiss || event.target !== event.currentTarget) return;
        event.preventDefault();
        onDismiss();
      }}
      className={CHAT_SHEET_CLASS}
    >
      {open && (
        <div className="flex flex-col gap-4">
          <div className="flex items-start justify-between gap-4">
            <h2 id={titleId} ref={titleRef} tabIndex={-1} className="heading-h3 min-w-0 break-words outline-offset-2">
              {title}
            </h2>
            <button type="button" aria-label="Close" onClick={onDismiss ?? onClose} className={`${CHAT_ICON_BUTTON_CLASS} -mt-2 -mr-2 text-foreground`}>
              <CloseIcon className="size-6" />
            </button>
          </div>
          {children}
          {footer}
        </div>
      )}
    </dialog>
  );
}
