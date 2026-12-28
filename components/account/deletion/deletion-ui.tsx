"use client";

import { useCallback, useEffect, useReducer, useRef, type ReactNode, type Ref, type RefObject } from "react";
import { oauthProviderNames, type OAuthProvider } from "@/lib/auth/oauth";

/**
 * Small parts the delete-account page (/account/delete, components/account/AccountDeletion.tsx) shares between its
 * states (docs/architecture.md, "Account deletion").
 */

/** The 20px warning mark (a triangle with a bar and a dot) beside an error line or the final question. Decorative. */
export function AlertIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`size-5 shrink-0 ${className}`.trim()}
    >
      <path d="M10 2.75 1.75 17.25h16.5L10 2.75Z" />
      <path d="M10 8v4.25" />
      <path d="M10 14.75h.01" />
    </svg>
  );
}

/**
 * An error line with the warning mark before it, top-aligned. `alert`: announced as it appears (off for a line that
 * focus is sent to, through the focused element's aria-describedby, so it isn't read twice).
 */
export function ErrorLine({ id, children, alert = true }: { id?: string; children: ReactNode; alert?: boolean }) {
  return (
    <p id={id} role={alert ? "alert" : undefined} className="body-s flex items-start gap-2 text-danger">
      <AlertIcon />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/**
 * A list with the brand's square markers (globals.css `square-bullets`, whose zero-width marker, unlike
 * `list-style: none`, keeps the list a list in Safari).
 */
export function SquareList({ items }: { items: readonly string[] }) {
  return (
    <div className="square-bullets">
      <ul className="body-m">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One section of the page: an h2 (heading-h4) labelling it, then its body 12px below. `focusable`: the h2 can take
 * focus from script (tabIndex -1), for the states that send focus to it.
 */
export function DeletionSection({
  id,
  title,
  focusable = false,
  titleRef,
  describedBy,
  children,
}: {
  id: string;
  title: string;
  focusable?: boolean;
  titleRef?: Ref<HTMLHeadingElement>;
  describedBy?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} ref={titleRef} tabIndex={focusable ? -1 : undefined} aria-describedby={describedBy} className="heading-h4">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * Moves focus to an element (by id, or a ref) once it's on screen: after the render that swaps it in (a step of
 * the flow), not before. The request re-renders the caller, so it's applied even when nothing else changed.
 */
export function useFocusById(): (target: string | RefObject<HTMLElement | null>) => void {
  const pending = useRef<string | RefObject<HTMLElement | null> | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const target = pending.current;
    if (!target) return;
    const element = typeof target === "string" ? document.getElementById(target) : target.current;
    if (!element) return;
    pending.current = null;
    element.focus();
  });
  return useCallback((target: string | RefObject<HTMLElement | null>) => {
    pending.current = target;
    rerender();
  }, []);
}

/** The account the page is for (pinned when it opened: components/account/AccountDeletion.tsx). */
export interface DeletionAccount {
  userId?: string;
  email?: string;
  /** How it signs in (Supabase's app_metadata.providers), display only. */
  providers?: string[];
}

/**
 * How this account confirms it's you here: `social`, the Google or Apple names it can use in a new tab when it has
 * no password (`email` provider) and the site offers them; null, it has a password (or nothing else is offered).
 */
export function socialOnlyReauth(account: DeletionAccount, offered: readonly OAuthProvider[]): string | null {
  const providers = account.providers;
  if (!providers || providers.includes("email")) return null;
  const usable = offered.filter((provider) => providers.includes(provider));
  return usable.length > 0 ? oauthProviderNames(usable, ["google", "apple"]) : null;
}
