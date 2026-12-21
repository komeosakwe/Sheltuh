"use client";

import Link from "next/link";
import { dismissNewsletterOptInNotice, useNewsletterOptInFailed } from "@/lib/auth/newsletter-optin-notice";

const actionClass = "inline-flex min-h-11 items-center px-3 text-sm underline underline-offset-4 hover:decoration-2";

/**
 * One line at the top of the page's main content when the weekly email ticked at sign-up couldn't be turned on
 * after the code was verified (lib/auth/newsletter-optin-notice.ts): what happened and where to fix it, with Settings
 * and Dismiss. Its line is a polite status (not urgent); nothing is rendered until there's something to say.
 */
export default function NewsletterOptInNotice() {
  const failed = useNewsletterOptInFailed();
  if (!failed) return null;
  return (
    <section aria-label="Weekly email" data-newsletter-optin-notice="" className="border-b border-surface-border bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-5 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-4 sm:px-8">
        <p role="status" className="body-s min-w-0 border-l-2 border-foreground pl-3 text-foreground sm:flex-1 sm:basis-80">
          We couldn&rsquo;t turn on the weekly email. You can turn it on in Settings.
        </p>
        <div className="-mx-3 flex min-w-0 flex-wrap">
          <Link href="/account" onClick={dismissNewsletterOptInNotice} className={actionClass}>
            Settings
          </Link>
          <button type="button" onClick={dismissNewsletterOptInNotice} className={actionClass}>
            Dismiss
          </button>
        </div>
      </div>
    </section>
  );
}
