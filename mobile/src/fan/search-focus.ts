/**
 * Scene's search entry opens the Search tab with its field focused (docs/design/app-fan-b1.md §6.2). The tab may
 * not be mounted yet when the entry is tapped, so the request waits until Search listens; a tab that's already
 * mounted hears it at once. One request focuses the field once.
 */

type Listener = () => void;

let pending = false;
let listener: Listener | null = null;

/** Asks Search to focus its field (now, or as soon as it's there). */
export function requestSearchFocus(): void {
  if (listener) listener();
  else pending = true;
}

/** Search's own: `focus` runs for each request, including one made before it listened. Returns the unsubscribe. */
export function onSearchFocusRequest(focus: Listener): () => void {
  listener = focus;
  if (pending) {
    pending = false;
    focus();
  }
  return () => {
    if (listener === focus) listener = null;
  };
}
