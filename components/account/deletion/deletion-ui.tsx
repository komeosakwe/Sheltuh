"use client";

import { useCallback, useEffect, useReducer, useRef, type ReactNode, type Ref } from "react";
import type { ApiError } from "@/lib/api/client";

/**
 * Small parts the delete-account page (/account/delete, components/account/AccountDeletion.tsx) shares between its
 * states (docs/design/account-deletion.md §5.2).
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
 * Moves focus to the element with an id once it's on screen: after the render that swaps it in (a step of the
 * flow), not before. The request re-renders the caller, so it's applied even when nothing else changed.
 */
export function useFocusById(): (id: string) => void {
  const pending = useRef<string | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const id = pending.current;
    if (!id) return;
    const element = document.getElementById(id);
    if (!element) return;
    pending.current = null;
    element.focus();
  });
  return useCallback((id: string) => {
    pending.current = id;
    rerender();
  }, []);
}

/** An error answer's `code` (lib/api/types.ts DeleteAccountErrorCode, AccountDeletionRequestErrorCode), if any. */
export function apiErrorCode(err: ApiError): string | undefined {
  const code = err.body?.code;
  return typeof code === "string" ? code : undefined;
}
