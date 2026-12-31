"use client";

import { useEffect, useRef, useState } from "react";
import SettingRow from "@/components/dashboard/ui/SettingRow";
import { ApiError } from "@/lib/api/client";
import { getSaleEmails, setSaleEmails } from "@/lib/api/organisers";
import { SessionExpiredError, useAuth } from "@/lib/auth/AuthContext";
import { useAccountOwner } from "@/lib/auth/useAccountOwner";

/** Where a sale email's "Turn off sale emails" link lands on Settings (lib/server/host-sale-email.ts). */
export const SALE_EMAILS_HASH = "#sale-emails";

const LOAD_FAILED = "Couldn’t load this setting. Refresh the page to try again.";

function failure(err: unknown): string {
  if (err instanceof SessionExpiredError) return "Your session has ended. Sign in again to change this.";
  if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.message) return err.message;
  return "Couldn’t change it. Try again.";
}

/**
 * Settings' Notifications card (Latte's 434:7610): "Sale emails", whether the
 * organiser is emailed when tickets to their events sell (GET and PUT
 * /organisers/me/sale-emails; docs/architecture.md, "Sale emails"). It saves
 * at once, on screen first and back if it's refused, saying why. Nothing is
 * shown until it's known, nor where the server can't send them yet. Opened
 * from the email's link, it takes the page (and focus) to the card.
 */
export default function SaleEmailsCard({ className }: { className: string }) {
  const { email } = useAuth();
  // Only ever as the account this page was opened for, even if another tab signs in as someone else.
  const { getOwnerToken } = useAccountOwner();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let cancelled = false;
    getSaleEmails(getOwnerToken).then(
      (setting) => {
        if (!cancelled && setting.available) setEnabled(setting.enabled);
      },
      () => {
        if (!cancelled) setLoadFailed(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [getOwnerToken]);

  const shown = enabled !== null || loadFailed;
  // The card arrives after the page, so the browser's own jump to the link's fragment found nothing.
  useEffect(() => {
    if (!shown || window.location.hash !== SALE_EMAILS_HASH) return;
    headingRef.current?.scrollIntoView({ block: "center" });
    headingRef.current?.focus({ preventScroll: true });
  }, [shown]);

  async function change(next: boolean) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    setEnabled(next);
    try {
      const setting = await setSaleEmails(next, getOwnerToken);
      setEnabled(setting.enabled);
      setMessage(setting.enabled ? "Sale emails are on." : "Sale emails are off.");
    } catch (err) {
      setEnabled(!next);
      setMessage(failure(err));
    } finally {
      setBusy(false);
    }
  }

  if (!shown) return null;
  return (
    <section id={SALE_EMAILS_HASH.slice(1)} className={`${className} scroll-mt-24`} aria-labelledby="settings-notifications-title">
      <h2 ref={headingRef} tabIndex={-1} id="settings-notifications-title" className="dash-h4 break-words">
        Notifications
      </h2>
      {enabled === null ? (
        <p role="alert" className="dash-body-s text-muted">
          {LOAD_FAILED}
        </p>
      ) : (
        <>
          <SettingRow
            title="Sale emails"
            description={`We email ${email ?? "you"} when tickets to your events sell. Sales close together share one email.`}
            checked={enabled}
            onCheckedChange={(next) => void change(next)}
          />
          <p role="status" className="dash-body-s text-muted empty:sr-only">
            {message}
          </p>
        </>
      )}
    </section>
  );
}
