import { AppState, type NativeEventSubscription } from "react-native";
import { watchOnline } from "~/door/useOnline";

/**
 * What the album's uploads need to know about the phone, outside React (they carry on while the album screen is
 * closed, as long as the app is in front): whether NetInfo says it's online, and whether the app is in front. Going to
 * the background aborts the PUTs under way (`pauseSignal`), and nothing new starts until it's back (`whenInFront`);
 * coming back in front, or back online, is heard by `onResume`'s listeners (the queues try again what failed for the
 * connection). Watched from the first `watchPhone()` until `stopWatchingPhone()` (tests).
 */

let online = true;
let inFront = AppState.currentState !== "background";
let pause = new AbortController();
let waiting: (() => void)[] = [];
const resumeListeners = new Set<() => void>();
let subscriptions: { app: NativeEventSubscription; net: () => void } | null = null;

function resumed() {
  for (const listener of [...resumeListeners]) listener();
}

function setInFront(next: boolean) {
  if (next === inFront) return;
  inFront = next;
  if (!next) {
    // What's under way stops (the PUT carries on from the same address once back), and nothing new starts.
    pause.abort();
    return;
  }
  pause = new AbortController();
  const released = waiting;
  waiting = [];
  for (const release of released) release();
  resumed();
}

/** Starts watching the app's state and the connection (once; later calls do nothing). */
export function watchPhone(): void {
  if (subscriptions) return;
  const app = AppState.addEventListener("change", (next) => {
    if (next === "background") setInFront(false);
    else if (next === "active") setInFront(true);
  });
  const net = watchOnline(
    (next) => {
      online = next;
    },
    () => {
      online = true;
      resumed();
    },
  );
  subscriptions = { app, net };
}

/** For tests: stops watching, and starts again from online and in front. */
export function stopWatchingPhone(): void {
  subscriptions?.app.remove();
  subscriptions?.net();
  subscriptions = null;
  online = true;
  setInFront(true);
  resumeListeners.clear();
}

/** Whether NetInfo says the phone is online (true until it has said otherwise). */
export const phoneOnline = (): boolean => online;

/** Resolves at once in front; in the background, once the app is back in front. */
export function whenInFront(): Promise<void> {
  if (inFront) return Promise.resolve();
  return new Promise((resolve) => waiting.push(resolve));
}

/** Aborted when the app goes to the background (a fresh one each time it's back in front). */
export const pauseSignal = (): AbortSignal => pause.signal;

/** Back in front, or back online after an offline spell. Returns the unsubscribe. */
export function onResume(listener: () => void): () => void {
  resumeListeners.add(listener);
  return () => {
    resumeListeners.delete(listener);
  };
}
