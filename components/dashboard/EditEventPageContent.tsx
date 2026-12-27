"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import EventEditor from "@/components/dashboard/EventEditor";
import BackLink from "@/components/ui/BackLink";
import { PageHeader } from "@/components/ui/Section";
import type { GetToken } from "@/lib/api/client";
import { getMyEvent } from "@/lib/api/events";
import type { EventRecord } from "@/lib/api/types";
import { accountKey } from "@/lib/auth/account";
import { useAuth } from "@/lib/auth/AuthContext";
import { useKeptWhileSignedOut } from "@/lib/auth/useKeptWhileSignedOut";
import { recheckOrganiser, useOrganiser } from "@/lib/auth/useOrganiser";
import { EVENTS_HREF } from "@/lib/organiser-nav";
import { LoadingState } from "@/components/ui/ProgressLoader";

/**
 * The page's h1, by what can be done with the event: "Edit event" for a
 * draft or rejected one (and while it loads), "Your submission" while it's
 * waiting for review (the dashboard's "View submission" leads here), and
 * "Your event" once it's published. Both of those open read-only.
 */
export function editEventPageTitle(event: Pick<EventRecord, "status"> | null): string {
  if (event?.status === "pending_review") return "Your submission";
  if (event?.status === "published") return "Your event";
  return "Edit event";
}

/**
 * The Manage event page's body (app/dashboard/[eventId]/page.tsx): the event in the editor's Manage layout
 * (Latte's FINAL frame 807:11475: its own top bar with "← Your events", its tabs and its menu), and the h1, which
 * says what the page is for this event. While there's no editor to show (loading, an error, no organiser
 * account), the way back and the h1 are shown on their own.
 */
export default function EditEventPageContent() {
  const auth = useAuth();
  const params = useParams<{ eventId: string }>();
  const { loading: organiserLoading, organiser } = useOrganiser();
  const account = accountKey(auth);
  // The event (or why it couldn't be loaded), and the account it was loaded for.
  const [loaded, setLoaded] = useState<{ account: string; event: EventRecord | null; error: string | null } | null>(null);

  const ready = auth.status === "signed-in" && organiser?.status === "approved";
  const getToken = auth.getAccessToken;
  // Signed in, with this account's organiser status loaded.
  const settled = auth.status === "signed-in" && !organiserLoading;
  // This account's own event; until another account has settled, the last one's (for the kept editor).
  const current = loaded && (loaded.account === account || !settled) ? loaded : null;
  const event = current?.event ?? null;
  const error = current?.error ?? null;
  // The editor was on screen: kept while the session has run out (or another
  // account's status is loading), so it stays mounted with the unsaved
  // changes and its own recovery can sign in again in place. Not after the
  // person's own Sign out; keyed by account, so another account never gets it.
  const editor = useKeptWhileSignedOut(ready && event !== null && !error, settled);

  useEffect(() => {
    if (!ready || account === null) return;
    let cancelled = false;
    getMyEvent(params.eventId, getToken)
      .then((record) => {
        if (!cancelled) setLoaded({ account, event: record, error: null });
      })
      .catch((err) => {
        if (!cancelled) setLoaded({ account, event: null, error: err instanceof Error ? err.message : "Couldn't load this event." });
      });
    return () => {
      cancelled = true;
    };
  }, [ready, account, getToken, params.eventId]);

  const editorShown = Boolean(event && editor?.value);
  return (
    <>
      {editorShown ? (
        // The editor's top bar and title block are the page's visible head: the h1 is for screen readers.
        <h1 className="sr-only">{editEventPageTitle(event)}</h1>
      ) : (
        <div className="flex flex-col gap-8">
          <BackLink href={EVENTS_HREF}>Your events</BackLink>
          <PageHeader flush size="md" eyebrow="Organiser" title={editEventPageTitle(event)} />
        </div>
      )}
      {renderBody()}
    </>
  );

  function renderBody() {
    if (!auth.configured) {
      return (
        <p role="alert" className="border-l-2 border-danger px-4 py-3 text-sm text-foreground">
          Accounts aren&rsquo;t configured in this environment yet.
        </p>
      );
    }

    if (event && editor?.value) {
      const as = editor.account;
      return (
        <EditorView
          key={as}
          event={event}
          getToken={getToken}
          payoutsEnabled={organiser ? organiser.payoutsEnabled === true : undefined}
          onCheckPayouts={async () => (await recheckOrganiser(getToken)).payoutsEnabled === true}
          organiserHasLogo={organiser ? Boolean(organiser.logoUrl) : undefined}
          eventReviewRequired={organiser?.eventReviewRequired === true}
          onSaved={(record) => setLoaded({ account: as, event: record, error: null })}
        />
      );
    }

    if (auth.status === "loading" || organiserLoading) {
      return <LoadingState text="Loading…" />;
    }

    if (auth.status !== "signed-in" || !organiser || organiser.status !== "approved") {
      return (
        <div className="rounded-card border border-foreground bg-card p-4">
          <p className="mb-3 text-foreground">You need an approved organiser application to manage events.</p>
          <Link href="/organisers/apply" className="btn btn-solid">
            Apply as an organiser
          </Link>
        </div>
      );
    }

    if (error) {
      return (
        <p role="alert" className="text-sm text-danger error-icon">
          {error}
        </p>
      );
    }

    return <LoadingState text="Loading event…" />;
  }
}

/**
 * The editor, in its Manage layout: the event's other pages (Insights, Orders, Check-in) are its tabs, and its QR
 * code and seat map are in its More ⋯ menu. One component wherever it's shown from, so it's never remounted
 * (losing edits).
 */
function EditorView({
  event,
  getToken,
  payoutsEnabled,
  onCheckPayouts,
  organiserHasLogo,
  eventReviewRequired,
  onSaved,
}: {
  event: EventRecord;
  getToken: GetToken;
  /** The organiser's, once known (the editor says when paid tickets need payouts before publishing). */
  payoutsEnabled: boolean | undefined;
  /** Reads the organiser again: whether their payouts are on now (rejects if it couldn't be read). */
  onCheckPayouts: () => Promise<boolean>;
  /** The organiser has no logo (false) or one (true), once known: the checklist suggests adding one. */
  organiserHasLogo: boolean | undefined;
  /** An admin checks this organiser's events before they go live (the editor's Publish… says so). */
  eventReviewRequired: boolean;
  onSaved: (record: EventRecord) => void;
}) {
  return (
    <EventEditor
      layout="manage"
      getToken={getToken}
      initial={event}
      payoutsEnabled={payoutsEnabled}
      onCheckPayouts={onCheckPayouts}
      organiserHasLogo={organiserHasLogo}
      eventReviewRequired={eventReviewRequired}
      onSaved={onSaved}
    />
  );
}
