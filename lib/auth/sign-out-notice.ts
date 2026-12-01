"use client";

import { useSyncExternalStore } from "react";

/**
 * A sign-out's outcome that has to outlive the button that asked for it:
 * when this browser ends up signed out (SessionAlreadyEndedError), the menu,
 * sidebar or settings card holding the button is gone, so the words are shown
 * by components/auth/SignOutNotice.tsx (at the top of the page's main
 * content, components/SiteFrame.tsx) instead. Also where the organiser rail,
 * too narrow for words, says why Log out failed.
 *
 * Also which sign-out attempt is the latest (`beginSignOutAttempt`): every
 * Sign out / Log out button shows its failure only while it's the latest
 * attempt, so pressing another one doesn't leave the same words in three places.
 */
export interface SignOutNotice {
  /** Changes with every notice, so the same words again are announced (and focused) again. */
  id: number;
  /**
   * `"still-signed-in"`: signing out everywhere failed (offered: Sign out of this device only; gone once signed
   * out). `"already-ended"`: this browser was already signed out (offered: Sign in).
   */
  kind: "still-signed-in" | "already-ended";
  text: string;
  /** The account whose sign-out it is (`"still-signed-in"` goes once another account, or none, is signed in here). */
  account?: string;
  /** "Sign out of this device only" (with `"still-signed-in"`). */
  thisDeviceOnly?: () => void;
  /** What had focus when the person pressed the button: Dismiss puts focus back there, if it's still on the page. */
  opener: HTMLElement | null;
}

let current: SignOutNotice | null = null;
let next = 0;
let attempt = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/**
 * Shows `notice`, the outcome of sign-out attempt `of` (beginSignOutAttempt's number), unless a newer attempt has
 * started since: then that one's outcome is what counts, and this one's isn't shown.
 */
export function showSignOutNotice(of: number, notice: Omit<SignOutNotice, "id">): void {
  if (of !== attempt) return;
  next += 1;
  current = { ...notice, id: next };
  emit();
}

export function dismissSignOutNotice(): void {
  if (current === null) return;
  current = null;
  emit();
}

/** A new sign-out attempt starts (any button): the notice goes, and earlier attempts' failures stop showing. Returns its number. */
export function beginSignOutAttempt(): number {
  attempt += 1;
  current = null;
  emit();
  return attempt;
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

/** The latest sign-out attempt's number (0 before any). */
export function useLatestSignOutAttempt(): number {
  return useSyncExternalStore(
    subscribe,
    () => attempt,
    () => 0,
  );
}
