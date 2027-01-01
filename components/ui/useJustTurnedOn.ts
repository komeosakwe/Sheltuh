import { useState } from "react";

/**
 * True from the render where `on` turns from false to true, until it turns false again: something the person just
 * did, not how it was when it loaded. `null` is "not known yet" (still loading), so the first known value is never a
 * change. Adjusts state during render (React's documented pattern for a changed prop), so the change and this land in
 * the same commit.
 */
export function useJustTurnedOn(on: boolean | null): boolean {
  const [last, setLast] = useState(on);
  const [just, setJust] = useState(false);
  if (on !== last) {
    setLast(on);
    setJust(last === false && on === true);
  }
  return just && on === true;
}
