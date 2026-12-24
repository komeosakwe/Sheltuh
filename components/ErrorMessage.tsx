"use client";

import { useEffect } from "react";
import DotsMark from "@/components/brand/DotsMark";
import { buttonClass } from "@/components/ui/Button";
import { reportPageError } from "@/lib/sentry/report";

/**
 * A page that broke while rendering (app/error.tsx, app/global-error.tsx), in
 * the 404's look (NotFoundMessage): what happened in plain words, Try again
 * and a way out. The error's own message is never shown; `digest` is the
 * reference Next logs a server error under. The link is a plain one: a full
 * load starts the app afresh.
 */
export default function ErrorMessage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => reportPageError(error), [error]);
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <div role="alert" className="mx-auto flex max-w-6xl *:max-w-2xl flex-col items-start px-5 py-20 sm:px-8 sm:py-24">
      <DotsMark size="lg" className="text-foreground" />
      <h1 className="display-lg mt-6">Something went wrong</h1>
      <p className="mt-4 max-w-md text-base leading-6 text-muted sm:text-lg sm:leading-7">
        This page didn&rsquo;t load properly. Try again, or head back to what&rsquo;s on.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <button type="button" onClick={retry} className={buttonClass("solid", "lg")}>
          Try again
        </button>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full load on purpose: the app's own state may be what broke */}
        <a href="/events" className={buttonClass("outline", "lg")}>
          See what&rsquo;s on
        </a>
      </div>
      {digest && (
        <p className="mt-6 text-sm leading-6 text-muted">
          Reference for support: <span className="font-mono">{digest}</span>
        </p>
      )}
    </div>
  );
}
