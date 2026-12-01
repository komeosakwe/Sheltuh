"use client";

import { useSyncExternalStore } from "react";

/**
 * A sign-out's outcome that has to outlive the button that asked for it:
 * when this browser ends up signed out (SessionAlreadyEndedError), the menu,
 * sidebar or settings card holding the button is gone, so the words are shown
 * by components/auth/SignOutNotice.tsx (in the root layout) instead. Also
 * where the organiser rail, too narrow for words, says why Log out failed.
 */
export interface SignOutNotice {
  /** Changes with every notice, so the same words again are announced again. */
  id: number;
  text: string;
  /** Only while signed in (still signed in after a failure): gone once signed out. */
  whileSignedIn: boolean;
  /** "Sign out of this device only", offered with a failure to sign out everywhere. */
  thisDeviceOnly?: () => void;
}

let current: SignOutNotice | null = null;
let next = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function showSignOutNotice(notice: Omit<SignOutNotice, "id">): void {
  next += 1;
  current = { ...notice, id: next };
  emit();
}

export function dismissSignOutNotice(): void {
  if (current === null) return;
  current = null;
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSignOutNotice(): SignOutNotice | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}
