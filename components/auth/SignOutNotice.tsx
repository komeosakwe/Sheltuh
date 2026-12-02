"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { useAuth } from "@/lib/auth/AuthContext";
import { dismissSignOutNotice, useSignOutNotice } from "@/lib/auth/sign-out-notice";
import { withNext } from "@/lib/safe-next-path";

const actionClass = "label-button inline-flex min-h-11 items-center rounded-control px-3 text-left hover:bg-hover focus-visible:bg-hover";

/** Focus the page's heading (made focusable), else its main, for when the notice's opener is gone. */
function focusPage() {
  const heading = document.querySelector<HTMLElement>("#main h1");
  if (heading) {
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus();
    if (document.activeElement === heading) return;
  }
  document.getElementById("main")?.focus();
}

/**
 * The sign-out notice (lib/auth/sign-out-notice.ts), in the page's flow at the top of its main content
 * (components/SiteFrame.tsx), never over the page: a band as wide as the page with the words, ruled on the left,
 * and its actions, which wrap under them on a phone. Each comes from the person pressing Sign out or Log out, so
 * focus moves to its words (an alert, read out once, `tabindex=-1`); Escape or Dismiss puts it away and focus
 * back on that button if it's still there, else on the page's heading. "Still signed in" offers Sign out of
 * this device only (and goes once signed out); "already signed out" offers Sign in, back to this page (and goes
 * once signed in again, however that's done; not while another account was already signed in when it showed).
 */
export default function SignOutNotice() {
  const notice = useSignOutNotice();
  const { status, userId } = useAuth();
  const pathname = usePathname() ?? "/";
  const messageRef = useRef<HTMLParagraphElement>(null);
  // "Still signed in" is the account's that pressed Sign out: gone once signed out, or another account is signed in.
  const stale = notice !== null && notice.kind === "still-signed-in" && (status !== "signed-in" || userId !== notice.account);
  const shownId = notice && !stale ? notice.id : null;

  useEffect(() => {
    if (stale) dismissSignOutNotice();
  }, [stale]);

  // Signed in again since an "already signed out" notice showed (any way in, not only its own Sign in link): it goes.
  const lastStatus = useRef(status);
  const noticeKind = notice?.kind;
  useEffect(() => {
    const before = lastStatus.current;
    lastStatus.current = status;
    if (status === "signed-in" && before !== "signed-in" && noticeKind === "already-ended") dismissSignOutNotice();
  }, [status, noticeKind]);

  // A new notice: its words take focus (and scroll into view, as focus does).
  useEffect(() => {
    if (shownId !== null) messageRef.current?.focus();
  }, [shownId]);

  if (!notice || stale) return null;

  function dismiss() {
    const opener = notice?.opener;
    dismissSignOutNotice();
    if (opener?.isConnected) {
      opener.focus();
      if (document.activeElement === opener) return;
    }
    focusPage();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    dismiss();
  }

  return (
    <section
      aria-label="Sign out"
      data-sign-out-notice=""
      onKeyDown={handleKeyDown}
      className="border-b border-surface-border bg-surface"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:px-8">
        <p
          key={notice.id}
          ref={messageRef}
          role="alert"
          tabIndex={-1}
          className="body-s min-w-0 border-l-2 border-danger pl-3 text-foreground outline-offset-2 sm:flex-1 sm:basis-80"
        >
          {notice.text}
        </p>
        <div className="-mx-3 flex min-w-0 flex-wrap">
          {notice.kind === "still-signed-in" && notice.thisDeviceOnly && (
            <button type="button" onClick={notice.thisDeviceOnly} className={actionClass}>
              Sign out of this device only
            </button>
          )}
          {notice.kind === "already-ended" && (
            <Link href={withNext("/login", pathname)} onClick={dismissSignOutNotice} className={actionClass}>
              Sign in
            </Link>
          )}
          <button type="button" onClick={dismiss} className={actionClass}>
            Dismiss
          </button>
        </div>
      </div>
    </section>
  );
}
