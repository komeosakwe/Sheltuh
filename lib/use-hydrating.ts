"use client";

import { useSyncExternalStore } from "react";

const neverChanges = () => () => {};

/**
 * True on the server and for the render that takes over its HTML, false ever after (and from the start for a page
 * rendered in the browser): useSyncExternalStore's server snapshot. For reading time-dependent parts against the
 * server's clock while its HTML is taken over, so both renders agree, and against the real one straight after.
 */
export function useHydrating(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => false,
    () => true,
  );
}
