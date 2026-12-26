"use client";

import { useEffect, useRef } from "react";

/**
 * Under a Sign out / Log out button whose "sign out everywhere" failed, the person still signed in
 * (lib/auth/useSignOutEverywhere.ts): why (an alert, read out when it arrives), then the way to at least
 * sign this browser out, "Sign out of this device only". `actionClassName` styles that button as its
 * surroundings' own buttons are (a menu row, a sidebar row, a small outline button). When it appears it's
 * brought into view if it isn't (the organiser drawer's Log out is at its foot, so the words would be below
 * the fold on a phone): `block: "nearest"`, no smooth scrolling.
 */
export default function SignOutFailed({
  error,
  onThisDeviceOnly,
  className = "",
  errorClassName = "",
  actionClassName,
}: {
  error: string;
  onThisDeviceOnly: () => void;
  className?: string;
  /** Extra classes for the words (a menu's row padding). */
  errorClassName?: string;
  actionClassName: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div ref={ref} data-sign-out-failed="" className={`flex flex-col gap-2 ${className}`.trim()}>
      <p role="alert" className={`body-s text-danger error-icon ${errorClassName}`.trim()}>
        {error}
      </p>
      <button type="button" onClick={onThisDeviceOnly} className={actionClassName}>
        Sign out of this device only
      </button>
    </div>
  );
}
