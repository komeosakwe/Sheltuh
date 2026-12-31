"use client";

import { useEffect } from "react";

/**
 * Marks <html data-pointer-input> while the last input was a tap or a click, so globals.css can drop
 * the focus outline then. Safari (every iPhone browser) shows `:focus-visible` on whatever a script or an
 * opening dialog focuses after a tap, because a tap never focuses the button itself: the phone menu
 * opened with a white box around Discover. Any key brings the outline back before focus moves;
 * text fields always keep theirs.
 */
export default function PointerFocus() {
  useEffect(() => {
    const root = document.documentElement;
    const pointer = () => root.setAttribute("data-pointer-input", "");
    const keyboard = () => root.removeAttribute("data-pointer-input");
    // Capture, so it's set before the tap's or key's own handlers move focus.
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keyboard, true);
    return () => {
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keyboard, true);
      keyboard();
    };
  }, []);
  return null;
}
