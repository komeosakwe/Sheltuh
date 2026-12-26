"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { SalesColumnKey } from "@/lib/sales";

/** How far a press moves before it's a drag, not a click. */
const DRAG_PX = 6;
/** This close to an edge, the board or the page scrolls. */
const EDGE_PX = 48;
const SCROLL_PX = 12;
const PUT_BACK_MS = 150;

export interface CardDrag {
  id: string;
  from: SalesColumnKey;
  /** The column under the pointer; null over none. */
  over: SalesColumnKey | null;
  /** Where the card started and its width, for the copy that follows the pointer. */
  left: number;
  top: number;
  width: number;
}

/**
 * Dragging a card to another column with a mouse or a pen (docs/design/sales-crm.md
 * §5.4). Touch scrolls as usual: Move does the same job there and by keyboard.
 * The copy that follows the pointer is moved directly (`copyRef`), so a drag
 * doesn't re-render the board. Escape, or letting go anywhere else, puts it back.
 */
export function useCardDrag({
  boardRef,
  onDrop,
  onDragging,
}: {
  /** The sideways scroller that holds the columns ([data-sales-column]). */
  boardRef: RefObject<HTMLElement | null>;
  onDrop: (id: string, to: SalesColumnKey) => void;
  onDragging: (dragging: boolean) => void;
}) {
  const [drag, setDrag] = useState<CardDrag | null>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => () => stopRef.current?.(), []);

  function columnAt(x: number, y: number): SalesColumnKey | null {
    const board = boardRef.current;
    if (!board) return null;
    const view = board.getBoundingClientRect();
    if (x < view.left || x > view.right) return null;
    for (const column of board.querySelectorAll<HTMLElement>("[data-sales-column]")) {
      const { left, right, top, bottom } = column.getBoundingClientRect();
      if (x >= left && x <= right && y >= top && y <= bottom) return column.dataset.salesColumn as SalesColumnKey;
    }
    return null;
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>, id: string, from: SalesColumnKey) {
    if (event.button !== 0 || event.pointerType === "touch" || stopRef.current) return;
    if (event.target instanceof Element && event.target.closest("[data-sales-move]")) return;
    const card = event.currentTarget;
    const { pointerId } = event;
    const start = { x: event.clientX, y: event.clientY };
    const box = card.getBoundingClientRect();
    let at = start;
    let over: SalesColumnKey | null = from;
    let state: "pressed" | "dragging" | "over" = "pressed";
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const root = document.documentElement;

    const follow = () => {
      if (copyRef.current) copyRef.current.style.transform = `translate(${at.x - start.x}px, ${at.y - start.y}px)`;
      const now = columnAt(at.x, at.y);
      if (now !== over) {
        over = now;
        setDrag((current) => current && { ...current, over: now });
      }
    };
    const scroll = () => {
      const board = boardRef.current;
      if (board) {
        const { left, right } = board.getBoundingClientRect();
        if (at.x < left + EDGE_PX) board.scrollLeft -= SCROLL_PX;
        else if (at.x > right - EDGE_PX) board.scrollLeft += SCROLL_PX;
      }
      if (at.y < EDGE_PX) window.scrollBy(0, -SCROLL_PX);
      else if (at.y > window.innerHeight - EDGE_PX) window.scrollBy(0, SCROLL_PX);
      follow();
      frame = requestAnimationFrame(scroll);
    };

    /** Stops following: `state` stays "over" until the button is let go, so that press isn't also a click. */
    const finish = (putBack: boolean) => {
      state = "over";
      cancelAnimationFrame(frame);
      root.style.userSelect = "";
      onDragging(false);
      const copy = copyRef.current;
      const home = card.isConnected ? card.getBoundingClientRect() : null;
      if (!putBack || !copy || !home || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return setDrag(null);
      copy.style.transition = `transform ${PUT_BACK_MS}ms ease-out`;
      copy.style.transform = `translate(${home.left - box.left}px, ${home.top - box.top}px)`;
      setDrag((current) => current && { ...current, over: from });
      timer = setTimeout(() => setDrag(null), PUT_BACK_MS);
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      stopRef.current = null;
    };
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      at = { x: e.clientX, y: e.clientY };
      if (state === "pressed" && Math.hypot(at.x - start.x, at.y - start.y) >= DRAG_PX) {
        state = "dragging";
        root.style.userSelect = "none";
        window.getSelection()?.removeAllRanges();
        onDragging(true);
        setDrag({ id, from, over, left: box.left, top: box.top, width: box.width });
        frame = requestAnimationFrame(scroll);
      }
    };
    const up = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const [was, to] = [state, columnAt(e.clientX, e.clientY)];
      stop();
      if (was === "pressed") return;
      // The click that follows a drag would open the record.
      const swallow = (click: MouseEvent) => {
        click.preventDefault();
        click.stopPropagation();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true));
      if (was === "over") return;
      const moved = to !== null && to !== from;
      finish(!moved);
      if (moved) onDrop(id, to);
    };
    const cancel = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return;
      const was = state;
      stop();
      if (was === "dragging") finish(true);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || state !== "dragging") return;
      e.preventDefault();
      e.stopPropagation();
      finish(true);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    // The page can go while a card is held.
    stopRef.current = () => {
      stop();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      if (state === "dragging") {
        root.style.userSelect = "";
        onDragging(false);
      }
    };
  }

  return { drag, copyRef, onPointerDown };
}
