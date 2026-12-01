"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { dismissSignOutNotice, useSignOutNotice } from "@/lib/auth/sign-out-notice";

const actionClass = "label-button min-h-11 shrink-0 rounded-control px-3 hover:bg-surface";

/**
 * The sign-out notice (lib/auth/sign-out-notice.ts), over the foot of the page in the page's theme: the words
 * (an alert, read out once when they arrive), "Sign out of this device only" when offered, and Dismiss. It
 * stays until dismissed or another sign-out starts; one about still being signed in goes once signed out.
 * Behind an open modal (the organiser drawer) it's inert, as the rest of the page is.
 */
export default function SignOutNotice() {
  const notice = useSignOutNotice();
  const { status } = useAuth();
  const stale = notice !== null && notice.whileSignedIn && status !== "signed-in";

  useEffect(() => {
    if (stale) dismissSignOutNotice();
  }, [stale]);

  if (!notice || stale) return null;
  return (
    <div
      key={notice.id}
      role="alert"
      data-surface="page"
      data-sign-out-notice=""
      className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-120 flex-wrap items-center gap-x-3 gap-y-1 rounded-control border border-surface-border bg-background py-2 pr-2 pl-4 text-foreground"
    >
      <p className="body-s min-w-0 flex-1 basis-56 text-danger">{notice.text}</p>
      <div className="flex shrink-0 flex-wrap gap-1">
        {notice.thisDeviceOnly && (
          <button type="button" onClick={notice.thisDeviceOnly} className={actionClass}>
            Sign out of this device only
          </button>
        )}
        <button type="button" onClick={dismissSignOutNotice} className={actionClass}>
          Dismiss
        </button>
      </div>
    </div>
  );
}
