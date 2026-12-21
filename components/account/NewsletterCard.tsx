"use client";

import { useCallback, useEffect, useState } from "react";
import SettingRow from "@/components/dashboard/ui/SettingRow";
import { Button } from "@/components/ui/Button";
import { LoadingState } from "@/components/ui/ProgressLoader";
import { Notice } from "@/components/ui/Section";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { ApiError } from "@/lib/api/client";
import { getMyNewsletter, setMyNewsletter } from "@/lib/api/newsletter";
import { SessionExpiredError, useAuth } from "@/lib/auth/AuthContext";
import { currentNewsletterConsent } from "@/lib/newsletter";
import { firstFieldError } from "@/lib/newsletter-errors";
import { cardHeadingClass, settingsCardClass } from "./ProfileCard";

/** The switch's words, from the consent registry: what's shown is what's recorded when it's turned on. */
const CONSENT = currentNewsletterConsent("settings");

export const NEWSLETTER_UNAVAILABLE = "Not available right now. Try again later.";
export const NEWSLETTER_ON = "Turned on. One email a week.";
export const NEWSLETTER_OFF = "Turned off. You won’t get the weekly email.";

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "unavailable" }
  | { status: "ready"; subscribed: boolean };

/** The weekly email isn't switched on for this deploy (503 `newsletter_unavailable`). */
function isUnavailable(err: unknown): boolean {
  return err instanceof ApiError && err.status === 503 && err.body?.code === "newsletter_unavailable";
}

function messageFor(err: unknown, fallback: string): string {
  if (err instanceof SessionExpiredError) return SESSION_EXPIRED_MESSAGE;
  // A 400's field error (an out-of-date page's consent version), not the generic line about highlighted fields.
  if (err instanceof ApiError && err.status === 400) return firstFieldError(err) ?? err.message;
  // The API's own words for what it refused (403 email not verified, 429 too many changes) and for no connection.
  if (err instanceof ApiError && (err.status === 0 || (err.status >= 400 && err.status < 500))) return err.message;
  return fallback;
}

function CardHeading() {
  return (
    <h2 id="newsletter-title" className={cardHeadingClass}>
      Notifications
    </h2>
  );
}

/**
 * Settings' Notifications card (Latte's 1120 Settings frames): one setting row, "Send me what's on each week" (the
 * weekly email, docs/architecture.md "Weekly email (beehiiv)"), with the registry's line under it and a switch.
 * Loaded once when the card mounts (GET /api/me/newsletter); while it loads, a loader; if it couldn't, why, with
 * Try again. Turning it on sends the Settings consent version, off sends none (PUT /api/me/newsletter): the switch
 * moves at once and keeps focus while it saves (busy), goes back if the save fails (said in an alert), and the
 * result is announced. Before the feature is switched on for this deploy (503 `newsletter_unavailable`), the
 * switch is disabled, with a short line saying so. `returnTo`: where a Sign in after an expired session comes back.
 *
 * Every request carries the token of the account the card was shown for (getAccessTokenFor, by its email): if this
 * browser's session has become another account's meanwhile (signed in elsewhere in another tab), the request is
 * refused before it's sent, so one account's switch never reads or changes another's. Rendered only while the
 * weekly email is switched on (NEXT_PUBLIC_NEWSLETTER: components/account/AccountContent.tsx).
 */
export default function NewsletterCard({ returnTo }: { returnTo: string }) {
  const { getAccessTokenFor, email } = useAuth();
  const getToken = useCallback(() => getAccessTokenFor({ email }), [getAccessTokenFor, email]);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getMyNewsletter(getToken, controller.signal).then(
      (result) => setLoad({ status: "ready", subscribed: result.subscribed }),
      (err: unknown) => {
        // Left the page (or a newer load started): nothing to show.
        if (controller.signal.aborted) return;
        setLoad(
          isUnavailable(err)
            ? { status: "unavailable" }
            : { status: "error", message: messageFor(err, "Couldn’t load your email settings.") },
        );
      },
    );
    return () => controller.abort();
  }, [getToken, attempt]);

  async function change(next: boolean) {
    if (load.status !== "ready" || saving) return;
    const before = load.subscribed;
    setLoad({ status: "ready", subscribed: next });
    setSaving(true);
    setSaveError(null);
    setSaved(null);
    try {
      const result = await setMyNewsletter(
        next ? { subscribed: true, consentVersion: CONSENT.version } : { subscribed: false },
        getToken,
      );
      setLoad({ status: "ready", subscribed: result.subscribed });
      setSaved(result.subscribed ? NEWSLETTER_ON : NEWSLETTER_OFF);
    } catch (err) {
      if (isUnavailable(err)) {
        setLoad({ status: "unavailable" });
      } else {
        setLoad({ status: "ready", subscribed: before });
        setSaveError(messageFor(err, "Couldn’t save that. Try again in a moment."));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={settingsCardClass} aria-labelledby="newsletter-title" data-newsletter-card="">
      <CardHeading />
      {load.status === "loading" && <LoadingState text="Loading…" />}
      {load.status === "error" && (
        <div className="flex flex-col items-start gap-3">
          <ActionErrorNotice message={load.message} returnTo={returnTo} />
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => {
              setLoad({ status: "loading" });
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {load.status === "unavailable" && (
        <>
          <SettingRow title={CONSENT.label} description={CONSENT.hint} checked={false} onCheckedChange={() => {}} disabled />
          <Notice>{NEWSLETTER_UNAVAILABLE}</Notice>
        </>
      )}
      {load.status === "ready" && (
        <SettingRow
          title={CONSENT.label}
          description={CONSENT.hint}
          checked={load.subscribed}
          onCheckedChange={(next) => void change(next)}
          busy={saving}
        />
      )}
      {saveError && <ActionErrorNotice message={saveError} returnTo={returnTo} />}
      {/* Always mounted, so the result is read out when it arrives. */}
      <p role="status" className="label-tag text-muted empty:hidden">
        {saved ?? ""}
      </p>
    </section>
  );
}

/** The demo's card: the switch, off and disabled (the page's one demo note already says accounts aren't available). */
export function DemoNewsletterCard() {
  return (
    <section className={settingsCardClass} aria-labelledby="newsletter-title" data-newsletter-card="">
      <CardHeading />
      <SettingRow title={CONSENT.label} description={CONSENT.hint} checked={false} onCheckedChange={() => {}} disabled />
    </section>
  );
}
