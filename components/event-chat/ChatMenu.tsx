"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { CHAT_SHEET_CLASS } from "./shared";

export interface ChatMenuItem {
  key: string;
  label: string;
  icon?: ReactNode;
  /** Delete, Block, Leave: the danger colour. */
  danger?: boolean;
  onSelect: () => void;
}

const ITEM_CLASS =
  "body-s flex min-h-11 w-full items-center gap-3 rounded-control px-3 text-start hover:bg-hover focus-visible:bg-hover lg-fine:min-h-10";

/**
 * A More menu (docs/design/event-chat.md §5.8): from 640 a `role="menu"` anchored to its button (a card with a 1px
 * foreground edge, radius 8, 4 in), below 640 the same items in a bottom sheet (`<dialog>`). Arrow keys, Home and End
 * move between items; Escape closes it and focus goes back to the button; choosing an item closes it first (the item
 * may open a sheet of its own, which takes focus). `align`: which edge of the button the menu lines up with.
 */
export default function ChatMenu({
  label,
  items,
  align = "end",
  buttonClassName,
  buttonLabel,
  buttonContent,
  buttonData,
  title,
}: {
  /** The menu's accessible name ("Chat options", "Message options"). */
  label: string;
  items: ChatMenuItem[];
  align?: "start" | "end";
  /** The button that opens it: its classes, its accessible name (when its content doesn't say), and what's in it. */
  buttonClassName: string;
  buttonLabel?: string;
  buttonContent: ReactNode;
  /** A data attribute for the button (`data-message-more`), so focus can be put back on it. */
  buttonData?: string;
  /** Shown at the top of the sheet below 640 (the quoted message). */
  title?: ReactNode;
}) {
  const wide = useMediaQuery("(min-width: 40rem)", true);
  const [open, setOpen] = useState(false);
  const [upward, setUpward] = useState(false);
  const menuId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  /** Where focus goes when the menu closes: back to the button, unless an item took it elsewhere. */
  const returnFocus = useRef(true);

  function menuItems(): HTMLElement[] {
    return Array.from(menuRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []);
  }

  function openMenu() {
    const button = buttonRef.current;
    if (button && wide) {
      // Opens upward when there isn't room under the button in its scrolling panel (or the window).
      const boundary = button.closest("[data-chat-scroll]")?.getBoundingClientRect().bottom ?? window.innerHeight;
      const room = boundary - button.getBoundingClientRect().bottom;
      setUpward(room < 56 * items.length + 16);
    }
    returnFocus.current = true;
    setOpen(true);
  }

  function close(focusButton: boolean) {
    returnFocus.current = focusButton;
    setOpen(false);
  }

  // The sheet below 640.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !wide && !dialog.open) dialog.showModal();
    if ((!open || wide) && dialog.open) dialog.close();
  }, [open, wide]);

  // The first item takes focus as the menu opens (once: later renders leave focus where the arrow keys put it).
  const focusFirst = useRef(false);
  useLayoutEffect(() => {
    if (open) focusFirst.current = true;
  }, [open]);
  useEffect(() => {
    if (!open || !focusFirst.current) return;
    const first = menuItems()[0];
    if (!first) return;
    focusFirst.current = false;
    first.focus();
  });

  // Focus back to the button once it's closed (Escape, a click outside, Tab away is left alone).
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open && returnFocus.current) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // A click or tap outside the menu closes it (from 640; the sheet has its backdrop).
  useEffect(() => {
    if (!open || !wide) return;
    function onPointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      returnFocus.current = false;
      setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, wide]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const all = menuItems();
    const index = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      event.preventDefault();
      all[(i + all.length) % all.length]?.focus();
    };
    switch (event.key) {
      case "ArrowDown":
        return go(index + 1);
      case "ArrowUp":
        return go(index - 1);
      case "Home":
        return go(0);
      case "End":
        return go(all.length - 1);
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        return close(true);
      case "Tab":
        return close(false);
    }
  }

  const list = (
    <div
      ref={menuRef}
      id={menuId}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={
        wide
          ? `absolute z-30 flex w-max min-w-56 flex-col rounded-control border border-foreground bg-card p-1 text-foreground ${
              align === "end" ? "right-0" : "left-0"
            } ${upward ? "bottom-full mb-1" : "top-full mt-1"}`
          : "flex flex-col gap-1"
      }
    >
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            close(false);
            item.onSelect();
          }}
          className={`${ITEM_CLASS} ${item.danger ? "text-danger" : ""}`.trim()}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
    </div>
  );

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-label={buttonLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        {...(buttonData ? { [`data-${buttonData}`]: "" } : {})}
        onClick={() => (open ? close(true) : openMenu())}
        className={buttonClassName}
      >
        {buttonContent}
      </button>
      {open && wide && list}
      {!wide && (
        <dialog
          ref={dialogRef}
          aria-label={label}
          onClose={() => {
            if (open) close(true);
          }}
          className={CHAT_SHEET_CLASS}
        >
          {open && (
            <div className="flex flex-col gap-3">
              {title}
              {list}
            </div>
          )}
        </dialog>
      )}
    </div>
  );
}
