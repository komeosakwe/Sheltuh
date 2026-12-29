/**
 * When the page has finished loading and the browser has a moment to spare: for code that nobody is waiting for
 * (usage analytics, error tracking), so downloading and starting it never competes with the page's own first paint,
 * photo and script on a slow phone. Resolves at the first of:
 *
 *   - the window's `load` event (at once if it has already fired), then an idle moment (requestIdleCallback, or
 *     IDLE_FALLBACK_MS where the browser has none: Safari, Instagram's in-app browser on iOS);
 *   - the visitor's first press, key, touch or turn of the wheel: they are using the page, so what they do next
 *     should be counted. Not the `scroll` event: the home banner's carousel scrolls itself as it advances, and
 *     that is nobody using the page;
 *   - SETTLED_AT_MOST_MS after it's first asked for, whatever else: a page whose `load` is held up by a slow
 *     image still starts them.
 *
 * One promise per page load. Outside a browser it resolves at once.
 */
export const SETTLED_AT_MOST_MS = 10_000;
/** The wait after `load` in a browser without requestIdleCallback. */
export const IDLE_FALLBACK_MS = 200;
/** The longest requestIdleCallback may hold off once `load` has fired. */
const IDLE_TIMEOUT_MS = 2_000;

const FIRST_USE_EVENTS = ["pointerdown", "keydown", "touchstart", "wheel"] as const;

let settled: Promise<void> | null = null;

export function whenPageSettled(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  settled ??= new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener("load", afterLoad);
      for (const name of FIRST_USE_EVENTS) window.removeEventListener(name, finish, true);
      resolve();
    };
    const afterLoad = () => {
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(finish, { timeout: IDLE_TIMEOUT_MS });
      else setTimeout(finish, IDLE_FALLBACK_MS);
    };
    const timer = setTimeout(finish, SETTLED_AT_MOST_MS);
    for (const name of FIRST_USE_EVENTS) window.addEventListener(name, finish, { capture: true, passive: true });
    if (document.readyState === "complete") afterLoad();
    else window.addEventListener("load", afterLoad);
  });
  return settled;
}
