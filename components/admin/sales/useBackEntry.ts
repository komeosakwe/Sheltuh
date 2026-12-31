"use client";

import { useEffect, useRef } from "react";

const KEY = "salesOpen";

/** What the browser's current history entry was added for. */
export function here(): string | null {
  const state = window.history.state as Record<string, unknown> | null;
  const name = state?.[KEY];
  return typeof name === "string" ? name : null;
}

/** Another address for the current entry, which keeps what it was added for. Next hears of it only when the state isn't one of its own. */
export function replaceAddress(address: string) {
  const name = here();
  window.history.replaceState(name ? { [KEY]: name } : null, "", address);
}

/** The page behind stays where it is when the entry goes again, so the browser isn't to scroll it back. */
function add(name: string) {
  window.history.scrollRestoration = "manual";
  window.history.pushState({ [KEY]: name }, "");
}

/**
 * Back, or a swipe, closes what's open over the page instead of leaving it:
 * a history entry goes on when `name` opens and comes off when it closes any
 * other way, so there's never one left over.
 *
 * `onBack` closes it, or returns false when it has to stay (it's asking about
 * something typed). `onForward`: someone went forward to an entry again, or
 * loaded the page again on one; `ready` once that can be answered. It opens it
 * again, or returns false when it can't be: then we go back off the entry.
 */
export function useBackEntry(name: string | null, ready: boolean, handlers: { onBack: () => boolean; onForward: (name: string) => boolean }) {
  /** There's an entry for what's open. */
  const added = useRef(false);
  /** It's being taken off: the browser says when it has gone. */
  const leaving = useRef(false);
  const latest = useRef({ name, ready, ...handlers });
  useEffect(() => {
    latest.current = { name, ready, ...handlers };
  });

  useEffect(() => {
    if (name) {
      if (added.current || leaving.current) return;
      if (here() !== name) add(name);
      added.current = true;
    } else if (added.current) {
      added.current = false;
      leaving.current = true;
      window.history.back();
    }
  }, [name]);

  useEffect(() => {
    if (!ready) return;
    const again = here();
    if (!again || latest.current.name || latest.current.onForward(again)) return;
    leaving.current = true;
    window.history.back();
  }, [ready]);

  useEffect(() => {
    const moved = () => {
      const { name: open, ready: canOpen, onBack, onForward } = latest.current;
      const now = here();
      if (leaving.current) {
        leaving.current = false;
        window.history.scrollRestoration = "auto";
        // Something else was opened before it had gone.
        if (open) {
          add(open);
          added.current = true;
        }
      } else if (open && added.current) {
        if (now === open) return;
        window.history.scrollRestoration = "auto";
        added.current = false;
        if (onBack()) return;
        add(open);
        added.current = true;
      } else if (now && canOpen && !onForward(now)) {
        leaving.current = true;
        window.history.back();
      }
    };
    window.addEventListener("popstate", moved);
    return () => {
      window.removeEventListener("popstate", moved);
      window.history.scrollRestoration = "auto";
    };
  }, []);
}
