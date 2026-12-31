import * as React from "react";
import type { ReactNode } from "react";

/**
 * React's ViewTransition. Next's own React build (the app's, at runtime) has it; React's stable 19.2 (which the
 * tests render with) doesn't yet, so there the page simply renders without the boundary: as Firefox does, a cut.
 */
const ViewTransition = (React as Partial<typeof React>).ViewTransition;

/**
 * The event page's part in "card to event page" (docs/design/motion.md: the owner's pick, the page pushed in from the
 * right). A navigation from an event card carries the `push` type (EventCard's link, `transitionTypes`); this
 * boundary mounting is what has React run that navigation as a view transition, and app/globals.css slides the whole
 * page (the root, under the site header, which stays put) for that type only. It names nothing itself
 * (`default="none"`), so every other navigation is the usual cut, as is any browser without view transitions or
 * their types (Firefox), and reduced motion. Nothing waits on it: the event's photo has its own load handler, so
 * React doesn't hold the page for it (nor is a first visit's largest paint ever a transition).
 */
export default function EventPageTransition({ children }: { children: ReactNode }) {
  if (!ViewTransition) return children;
  return <ViewTransition default="none">{children}</ViewTransition>;
}
