"use client";

import { buttonClass } from "@/components/ui/Button";
import { useAuth } from "@/lib/auth/AuthContext";

/**
 * Under the header on every page while a stored session couldn't be restored
 * because sign-in's code didn't download (AuthContext's `accountLoadFailed`):
 * the person isn't shown as signed out, just told, with Try again. It goes by
 * itself once the download works (back online, the tab shown again).
 */
export default function AccountLoadFailed() {
  const { accountLoadFailed, retryAccountLoad } = useAuth();
  if (!accountLoadFailed) return null;
  return (
    <div role="alert" className="border-b border-surface-border bg-surface">
      <div className="page-container flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
        <p className="min-w-0 flex-1 text-sm leading-5">Couldn’t load your account. Check your connection and try again.</p>
        <button type="button" onClick={retryAccountLoad} className={buttonClass("outline", "sm", "min-h-11")}>
          Try again
        </button>
      </div>
    </div>
  );
}
