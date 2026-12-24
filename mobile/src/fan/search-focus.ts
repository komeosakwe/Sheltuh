import type { EventCategory } from "~/shared";

/**
 * Scene's search entry opens the Search tab with its field focused (docs/design/app-fan-b1.md §6.2). Scene leaves a
 * request and then navigates; Search takes it when it comes into view (its focus effect) and focuses the field
 * then, never while it's out of view. One request focuses the field once.
 */

let pending = false;

/** Scene's: asks Search to focus its field the next time it comes into view. Call it before navigating. */
export function requestSearchFocus(): void {
  pending = true;
}

/** Search's: whether a request is waiting, using it up. */
export function takeSearchFocusRequest(): boolean {
  const asked = pending;
  pending = false;
  return asked;
}

let pendingScene: EventCategory | null = null;

/** The event page's "See all" beside Similar nearby: Search shows this scene's events the next time it comes into view. */
export function requestSearchScene(category: EventCategory): void {
  pendingScene = category;
}

/** Search's: the scene asked for, using it up, or null. */
export function takeSearchSceneRequest(): EventCategory | null {
  const asked = pendingScene;
  pendingScene = null;
  return asked;
}
