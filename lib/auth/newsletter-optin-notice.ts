"use client";

import { useSyncExternalStore } from "react";

/**
 * The weekly email ticked at sign-up couldn't be turned on after /verify
 * (components/auth/VerifyForm.tsx). That form has already moved on, so the
 * words are shown by components/auth/NewsletterOptInNotice.tsx at the top of
 * the page's main content (components/SiteFrame.tsx): "We couldn't turn on
 * the weekly email. You can turn it on in Settings."
 *
 * Held here for this tab, and in sessionStorage too, so a full page load
 * still shows it once: whoever reads it first takes it out of storage. It goes
 * when the notice is dismissed.
 */

const KEY = "sheltuh:newsletter-optin-failed";

let failed: boolean | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** This tab's storage, or null where the browser refuses it (then the notice lasts only until a full page load). */
function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function read(): boolean {
  if (failed === null) {
    const store = storage();
    try {
      failed = store?.getItem(KEY) === "1";
      if (failed) store?.removeItem(KEY);
    } catch {
      failed = false;
    }
  }
  return failed;
}

/** The opt-in after verifying failed: say so on whatever page they're on now, or the next one. */
export function noteNewsletterOptInFailed(): void {
  failed = true;
  try {
    storage()?.setItem(KEY, "1");
  } catch {
    // Storage refused: it still shows in this tab.
  }
  emit();
}

/** Dismissed (or shown and done with). */
export function dismissNewsletterOptInNotice(): void {
  failed = false;
  try {
    storage()?.removeItem(KEY);
  } catch {
    // Storage refused: nothing was kept there.
  }
  emit();
}

/** Tests only: forget the in-memory state, so the next read comes from storage again. */
export function resetNewsletterOptInNoticeForTests(): void {
  failed = null;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useNewsletterOptInFailed(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
