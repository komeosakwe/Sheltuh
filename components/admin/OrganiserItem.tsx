"use client";

import { useEffect, useRef, useState } from "react";
import MessageField from "@/components/messages/MessageField";
import { Button } from "@/components/ui/Button";
import FormattedText from "@/components/ui/FormattedText";
import { Notice } from "@/components/ui/Section";
import {
  adminApproveOrganiser,
  adminListOrganisers,
  adminRejectOrganiser,
  adminRemoveFeaturedVideo,
  adminRemoveOrganiserCover,
  adminRemoveOrganiserLogo,
  adminRemoveOrganiserTags,
  adminSetEventReviewRequired,
} from "@/lib/api/admin";
import { ApiError, type GetToken } from "@/lib/api/client";
import { featuredVideoPageUrl } from "@/lib/api/featured-video";
import { organiserTagLabel } from "@/lib/api/organiser-tags";
import type { AdminOrganiserRecord } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/session-token";
import { formatDayTime, formatTimeAgo } from "@/lib/format";
import { validateMessage } from "@/lib/message-text";
import { SOCIAL_HANDLE_FIELDS, websiteHostname } from "@/lib/organiser-profile";
import { eventCategoryLabel } from "@/lib/types";
import AddOrganiserPicture from "./AddOrganiserPicture";
import AdminOrganiserBanner from "./AdminOrganiserBanner";
import AdminOrganiserCover from "./AdminOrganiserCover";
import AdminOrganiserLogo from "./AdminOrganiserLogo";
import { actionErrorText } from "./action-error";
import { adminCardClass } from "./admin-ui";
import AdminSessionExpired from "./AdminSessionExpired";
import OrganiserEditLog from "./OrganiserEditLog";
import OrganiserProAccess from "./OrganiserProAccess";
import { SUSPEND_REASON_MAX } from "./SuspendOrganiserDialog";
import { formatLoggedVideo, formatOrganiserFieldValue, ORGANISER_FIELD_LABELS } from "./organiser-fields";

export { actionErrorText };

/** How a no-longer-pending organiser stands: rejected at review, or suspended (taken down) by an admin. */
export type OrganiserStanding =
  | { kind: "suspended"; at: string; reason?: string }
  | { kind: "rejected"; at?: string; reason?: string };

/**
 * A rejected organiser was suspended when their newest log entry of kind
 * "suspended" is their latest review (a takedown sets reviewedAt in the same
 * transaction); a later rejection, after they reapplied, makes it a plain
 * rejection again. The API has no flag for it. Null unless rejected.
 */
export function organiserStanding(item: AdminOrganiserRecord): OrganiserStanding | null {
  if (item.status !== "rejected") return null;
  const suspension = item.recentEdits.find((entry) => entry.kind === "suspended");
  if (suspension && (!item.reviewedAt || Date.parse(suspension.at) >= Date.parse(item.reviewedAt))) {
    return { kind: "suspended", at: suspension.at, reason: item.rejectionReason ?? suspension.reason };
  }
  return { kind: "rejected", at: item.reviewedAt, reason: item.rejectionReason };
}

/** The heading's id: focus moves here when the item before it leaves the list. */
export function organiserHeadingId(organiserId: string) {
  return `organiser-${organiserId}`;
}

/** The "Suspend…" button's id: focus comes back here when the dialog is cancelled. */
export function suspendButtonId(organiserId: string) {
  return `suspend-open-${organiserId}`;
}

/** An action that changes the record in place: a removal, a picture added, a banner changed, whether their events are reviewed first, or their log after free Pro access changed. */
type RecordAction = keyof typeof REMOVABLE | "addLogo" | "cover" | "eventReview" | "proAccess";

/**
 * One record change at a time for an organiser: each response replaces their
 * whole record in the list, so two in flight could land out of order and the
 * older one would bring back what the newer one removed. `claim` starts one
 * (false if another is in flight); `release` ends it, success or failure.
 */
export interface RecordActionLock {
  inFlight: RecordAction | null;
  claim: (action: RecordAction) => boolean;
  release: () => void;
}

/** When a record last changed, its log included. */
function lastChanged({ updatedAt, reviewedAt, recentEdits }: AdminOrganiserRecord): number {
  return Math.max(...[updatedAt, reviewedAt, ...recentEdits.map((entry) => entry.at)].map((at) => (at ? Date.parse(at) : 0)));
}

function categoryLabel(value: string) {
  return eventCategoryLabel(value);
}

/**
 * One organiser in the admin queue: who they are, everything they've put on
 * (or for) their public profile as plain text, their recent profile changes,
 * and the actions for their status: Approve / Reject while pending, Suspend…
 * once approved (the dialog itself is the queue's). Rejected organisers say
 * whether they were rejected or suspended, when, and why. A featured video,
 * logo, cover photo or their own-word chips can be removed, with a reason,
 * whatever their status (`onUpdated` gets the record without it), one
 * change to the record at a time.
 */
export default function OrganiserItem({
  item,
  getToken,
  onRemoved,
  onSuspend,
  reauthOwner,
  onClaimReauth,
  onUpdated,
}: {
  item: AdminOrganiserRecord;
  getToken: GetToken;
  /** The record changed in place (its featured video, logo, cover or own words removed); `message` is announced. */
  onUpdated?: (item: AdminOrganiserRecord, message: string) => void;
  /** It left this list (approved or rejected here, or already reviewed); `message` is announced. */
  onRemoved: (item: AdminOrganiserRecord, message: string) => void;
  onSuspend: (item: AdminOrganiserRecord) => void;
  /** Who shows the sign-in form after a session expired (only one may). */
  reauthOwner: string | null;
  onClaimReauth: (owner: string | null) => void;
}) {
  const id = item.organiserId;
  const headingId = organiserHeadingId(id);
  const standing = organiserStanding(item);
  const [inFlight, setInFlight] = useState<RecordAction | null>(null);
  // Set as soon as one is claimed, so a second claim before the next render is refused too.
  const claimed = useRef<RecordAction | null>(null);
  const lock: RecordActionLock = {
    inFlight,
    claim: (action) => {
      if (claimed.current) return false;
      claimed.current = action;
      setInFlight(action);
      return true;
    },
    release: () => {
      claimed.current = null;
      setInFlight(null);
    },
  };

  /** Their record as the list has it now, for what's still on its way when it changes. */
  const latest = useRef(item);
  useEffect(() => {
    latest.current = item;
  }, [item]);

  /**
   * Free Pro access changed (the lock is held since before it was sent): their
   * record is fetched again, for its log, then the list announces it. An
   * answer older than what the list has by then is left out.
   */
  async function proAccessChanged(message: string) {
    let record: AdminOrganiserRecord | undefined;
    try {
      const page = await adminListOrganisers({ status: item.status, q: item.contactEmail, limit: 50 }, getToken);
      record = page.items.find((found) => found.organiserId === id);
    } catch {
      // The change itself is saved; the message says how to see it in the log.
    } finally {
      lock.release();
    }
    const fresh = record !== undefined && lastChanged(record) >= lastChanged(latest.current) ? record : null;
    onUpdated?.(fresh ?? latest.current, fresh ? message : `${message} Reload the page to see it in their log.`);
  }

  const handle = primaryHandle(item);
  const links = profileLinks(item);
  // A website that isn't an http(s) address is never linked, but the admin still sees what was given.
  const unlinkedWebsite = item.websiteUrl && !websiteHostname(item.websiteUrl) ? item.websiteUrl : null;

  return (
    <li className={`${adminCardClass} p-4 sm:p-6`}>
      <article aria-labelledby={headingId} className="flex flex-col gap-6 md:flex-row md:items-start md:gap-8">
        <span
          aria-hidden="true"
          className="hidden size-18 shrink-0 place-items-center rounded-full bg-signal text-2xl leading-8 font-bold text-ink md:grid"
        >
          {initialsOf(item.displayName)}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-4">
        <header className="flex flex-col gap-1">
          {standing && (
            <p className={`eyebrow ${standing.kind === "suspended" ? "text-danger" : "text-muted"}`}>
              {standing.kind === "suspended" ? "Suspended" : "Rejected"}
            </p>
          )}
          <h3
            id={headingId}
            tabIndex={-1}
            className="text-xl leading-7 font-bold break-words outline-offset-2"
          >
            {item.displayName}
          </h3>
          <p className="font-mono text-xs leading-4 text-muted">
            Applied {formatDayTime(item.createdAt)}
            {item.status === "pending" && <> · {formatTimeAgo(item.createdAt)}</>}
            {item.reviewedAt && <> · Reviewed {formatDayTime(item.reviewedAt)}</>}
          </p>
        </header>

        {/* Label above value on phones; from sm, labels (Mono/S) in a column with their values aligned beside them.
            Contact, Handle, Links, Categories and About as the Figma shows them; anything else they've put on
            their profile only when it's there (it can be removed below). */}
        <dl className="flex flex-col gap-2 text-sm leading-[1.3] tracking-[-0.0075em] sm:grid sm:grid-cols-[7.5rem_1fr] sm:gap-x-4 sm:gap-y-2">
          <div className={ROW_CLASS}>
            <dt className={DT_CLASS}>Contact</dt>
            <dd className="min-w-0">
              <a
                href={`mailto:${item.contactEmail}`}
                className="break-all hover:underline hover:underline-offset-4 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
              >
                {item.contactEmail}
              </a>
            </dd>
          </div>
          {handle && (
            <div className={ROW_CLASS}>
              <dt className={DT_CLASS}>Handle</dt>
              <dd className="min-w-0 break-all">{handle}</dd>
            </div>
          )}
          <div className={ROW_CLASS}>
            <dt className={DT_CLASS}>Links</dt>
            <dd className="min-w-0 break-all">
              {links.length > 0 || unlinkedWebsite ? (
                links.map((link, i) => (
                  <span key={link.href}>
                    {i > 0 && <span aria-hidden="true"> · </span>}
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noopener noreferrer nofollow ugc"
                      className="hover:underline hover:underline-offset-4 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
                    >
                      {link.text}{" "}
                      <span className="sr-only">(opens in a new tab)</span>
                    </a>
                  </span>
                ))
              ) : (
                <span className="text-muted">None given</span>
              )}
              {unlinkedWebsite && (
                <span>
                  {links.length > 0 && <span aria-hidden="true"> · </span>}
                  <span data-unlinked-website="">{unlinkedWebsite}</span>
                  <span className="text-muted"> (not a web address, so not linked)</span>
                </span>
              )}
            </dd>
          </div>
          <div className={ROW_CLASS}>
            <dt className={DT_CLASS}>Categories</dt>
            <dd className="min-w-0 break-words">{item.categories.map(categoryLabel).join(" · ")}</dd>
          </div>
          {item.profileTags != null && item.profileTags.length > 0 && (
            <div className={ROW_CLASS}>
              <dt className={DT_CLASS}>{ORGANISER_FIELD_LABELS.profileTags}</dt>
              <dd className="min-w-0 break-words">{item.profileTags.map(organiserTagLabel).join(" · ")}</dd>
            </div>
          )}
          {item.customTags && item.customTags.length > 0 && (
            <div className={ROW_CLASS}>
              <dt className={DT_CLASS}>{ORGANISER_FIELD_LABELS.customTags}</dt>
              {/* In curly quotes, so stray spaces show. */}
              <dd className="min-w-0 break-words">{item.customTags.map((word) => `“${word}”`).join(", ")}</dd>
            </div>
          )}
          <div className={ROW_CLASS}>
            <dt className={DT_CLASS}>About</dt>
            {/* As the public profile shows it (bold, italic, underline): components/ui/FormattedText.tsx. */}
            <dd className="min-w-0 break-words whitespace-pre-wrap">
              <FormattedText text={item.description} />
            </dd>
          </div>
          {item.featuredVideo && (
            <div className={ROW_CLASS}>
              <dt className={DT_CLASS}>{ORGANISER_FIELD_LABELS.featuredVideo}</dt>
              <dd className="flex min-w-0 flex-col items-start">
                <a
                  href={featuredVideoPageUrl(item.featuredVideo)}
                  target="_blank"
                  rel="noopener noreferrer nofollow ugc"
                  className="inline-flex min-h-11 items-center break-all underline underline-offset-4 hover:decoration-2"
                >
                  <span>
                    {formatLoggedVideo(`${item.featuredVideo.provider}:${item.featuredVideo.id}`)}{" "}
                    <span className="sr-only">(opens in a new tab)</span>
                  </span>
                </a>
              </dd>
            </div>
          )}
          {item.logoUrl && (
            <div className={ROW_CLASS}>
              <dt className={DT_CLASS}>{ORGANISER_FIELD_LABELS.logo}</dt>
              <dd className="flex min-w-0 flex-col items-start">
                <AdminOrganiserLogo logoUrl={item.logoUrl} organiserName={item.displayName} getToken={getToken} />
              </dd>
            </div>
          )}
          {!item.logoUrl && item.status === "approved" && onUpdated && (
            <div className={ROW_CLASS}>
              <dt className={DT_CLASS}>{ORGANISER_FIELD_LABELS.logo}</dt>
              <dd className="flex min-w-0 flex-col items-start gap-2">
                <span>No picture yet</span>
                <AddOrganiserPicture item={item} getToken={getToken} onUpdated={onUpdated} lock={lock} />
              </dd>
            </div>
          )}
          {item.coverUrl && (
            <div className={ROW_CLASS}>
              <dt className={DT_CLASS}>{ORGANISER_FIELD_LABELS.cover}</dt>
              <dd className="flex min-w-0 flex-col items-start">
                <AdminOrganiserCover
                  coverUrl={item.coverSmallUrl ?? item.coverUrl}
                  organiserName={item.displayName}
                  getToken={getToken}
                />
              </dd>
            </div>
          )}
        </dl>

        {onUpdated && item.status === "approved" && (
          <AdminOrganiserBanner item={item} getToken={getToken} onUpdated={onUpdated} lock={lock} />
        )}

        {onUpdated && (item.featuredVideo || item.logoUrl || item.coverUrl || (item.customTags?.length ?? 0) > 0) && (
          <div className="flex flex-col items-start gap-3">
            {item.featuredVideo && (
              <RemoveContent kind="video" item={item} getToken={getToken} onUpdated={onUpdated} lock={lock} />
            )}
            {item.logoUrl && (
              <RemoveContent kind="logo" item={item} getToken={getToken} onUpdated={onUpdated} lock={lock} />
            )}
            {item.coverUrl && (
              <RemoveContent kind="cover" item={item} getToken={getToken} onUpdated={onUpdated} lock={lock} />
            )}
            {(item.customTags?.length ?? 0) > 0 && (
              <RemoveContent kind="customTags" item={item} getToken={getToken} onUpdated={onUpdated} lock={lock} />
            )}
          </div>
        )}

        {standing && <StandingLine standing={standing} />}

        {!standing && item.rejectionReason && (
          <p className="text-sm break-words whitespace-pre-wrap">
            <span className="text-muted">Earlier rejection: </span>
            {item.rejectionReason}
          </p>
        )}

        {/* A new application has no changes yet; the Figma shows none. */}
        {(item.status !== "pending" || item.recentEdits.length > 0) && <OrganiserEditLog edits={item.recentEdits} />}

        {item.status === "approved" && (
          <EventReviewSwitch item={item} getToken={getToken} onUpdated={onUpdated} lock={lock} />
        )}

        {/* A suspended organiser's free access can still be ended. */}
        {onUpdated && (item.status === "approved" || standing?.kind === "suspended") && (
          <OrganiserProAccess
            organiserId={id}
            name={item.displayName}
            canGive={item.status === "approved"}
            getToken={getToken}
            lock={lock}
            reauth={{ withForm: reauthOwner === id, claim: () => onClaimReauth(id), release: () => reauthOwner === id && onClaimReauth(null) }}
            onChanged={(message) => void proAccessChanged(message)}
          />
        )}

        </div>
        {(item.status === "pending" || item.status === "approved") && (
          <div className="flex w-full shrink-0 flex-col gap-3 md:w-50">
        {item.status === "pending" && (
          <ReviewActions
            item={item}
            getToken={getToken}
            onRemoved={onRemoved}
            reauthOwner={reauthOwner}
            onClaimReauth={onClaimReauth}
          />
        )}

        {item.status === "approved" && (
          <div>
            <Button
              id={suspendButtonId(id)}
              variant="danger"
              size="sm"
              className="min-h-11"
              onClick={() => onSuspend(item)}
            >
              Suspend…
            </Button>
          </div>
        )}
          </div>
        )}
      </article>
    </li>
  );
}

/** "Suspended Tue 20 Oct, 3:10 pm · Reason: …" (or "Rejected …"). */
function StandingLine({ standing }: { standing: OrganiserStanding }) {
  const verb = standing.kind === "suspended" ? "Suspended" : "Rejected";
  return (
    <p className="text-sm break-words whitespace-pre-wrap">
      <span className={standing.kind === "suspended" ? "font-semibold text-danger" : "font-semibold"}>{verb}</span>
      {standing.at && (
        <>
          {" "}
          <time dateTime={standing.at}>{formatDayTime(standing.at)}</time>
        </>
      )}
      {standing.reason && (
        <>
          <span className="text-muted"> · Reason: </span>
          {standing.reason}
        </>
      )}
    </p>
  );
}

/** A label/value row: stacked on phones, cells of the list's grid from sm. */
const ROW_CLASS = "flex flex-col sm:contents";
/** A detail's label, as the organiser cards draw it (807:11081): Mono/S in text/secondary. */
const DT_CLASS = "font-mono text-xs leading-5 text-muted";

/** "Rooftop Riso Club" → "RR": the card's orange initials circle. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  const letters = words.slice(0, 2).map((w) => Array.from(w.replace(/^[^\p{L}\p{N}]+/u, ""))[0] ?? "");
  return letters.join("").toUpperCase();
}

/** Where each handle lives, for the Links row ("instagram.com/printclub.melb"). */
const HANDLE_LINK_BASES: Record<(typeof SOCIAL_HANDLE_FIELDS)[number]["field"], string> = {
  instagramHandle: "instagram.com/",
  tiktokHandle: "tiktok.com/@",
  spotifyPath: "open.spotify.com/",
  soundcloudHandle: "soundcloud.com/",
  youtubeChannel: "youtube.com/",
  facebookPage: "facebook.com/",
  xHandle: "x.com/",
  linkedinPath: "linkedin.com/",
};

/** Their first @ username (Instagram, then TikTok, then X), as "@name". */
export function primaryHandle(item: AdminOrganiserRecord): string | null {
  for (const field of ["instagramHandle", "tiktokHandle", "xHandle"] as const) {
    const value = item[field];
    if (value) return formatOrganiserFieldValue(field, value);
  }
  return null;
}

/**
 * Every link they've given, social profiles first and then their website,
 * shown without "https://". Organiser-supplied, so the links are nofollow ugc
 * and open without a referrer or opener; a website that isn't http(s) is left out.
 */
export function profileLinks(item: AdminOrganiserRecord): { href: string; text: string }[] {
  const links: { href: string; text: string }[] = [];
  for (const { field } of SOCIAL_HANDLE_FIELDS) {
    const value = item[field];
    if (!value) continue;
    const text = `${HANDLE_LINK_BASES[field]}${value}`;
    links.push({ href: `https://${text}`, text });
  }
  const hostname = item.websiteUrl ? websiteHostname(item.websiteUrl) : null;
  if (item.websiteUrl && hostname) links.push({ href: item.websiteUrl, text: hostname });
  return links;
}

function ReviewActions({
  item,
  getToken,
  onRemoved,
  reauthOwner,
  onClaimReauth,
}: {
  item: AdminOrganiserRecord;
  getToken: GetToken;
  onRemoved: (item: AdminOrganiserRecord, message: string) => void;
  reauthOwner: string | null;
  onClaimReauth: (owner: string | null) => void;
}) {
  const id = item.organiserId;
  const reasonId = `reject-reason-${id}`;
  const rejectOpenId = `reject-open-${id}`;
  const approveId = `approve-${id}`;
  const rejectConfirmId = `reject-confirm-${id}`;
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The session ran out during this action: sign in again (the reason is kept), then retry it. */
  const [expired, setExpired] = useState<"approve" | "reject" | null>(null);
  // Opening the reject form focuses its reason; Cancel returns to "Reject";
  // signing in again returns to the action that failed.
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingFocus.current) return;
    const element = document.getElementById(pendingFocus.current);
    if (!element) return; // Not rendered yet.
    pendingFocus.current = null;
    element.focus();
  });

  /** A failure that isn't about the reason: already reviewed (it leaves the list), session, or a message. */
  function failed(err: unknown, action: "approve" | "reject", fallback: string) {
    if (err instanceof ApiError && (err.status === 409 || err.status === 404)) {
      onRemoved(item, `${item.displayName} was already reviewed, so it’s been taken off this list.`);
      return;
    }
    if (err instanceof SessionExpiredError) {
      setExpired(action);
      onClaimReauth(id);
    } else {
      setError(actionErrorText(err, fallback));
    }
    setBusy(null);
  }

  function clearErrors() {
    setError(null);
    if (expired) {
      setExpired(null);
      if (reauthOwner === id) onClaimReauth(null);
    }
  }

  async function approve() {
    if (busy) return;
    clearErrors();
    setBusy("approve");
    try {
      await adminApproveOrganiser(id, getToken);
      onRemoved(item, `Approved ${item.displayName}.`);
    } catch (err) {
      failed(err, "approve", "Couldn’t approve this application. Try again.");
    }
  }

  async function reject() {
    if (busy) return;
    clearErrors();
    const invalid = validateMessage(reason, { label: "Reasons", empty: "Enter a reason." });
    setReasonError(invalid);
    if (invalid) {
      document.getElementById(reasonId)?.focus();
      return;
    }
    setBusy("reject");
    try {
      await adminRejectOrganiser(id, reason.trim(), getToken);
      onRemoved(item, `Rejected ${item.displayName}.`);
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors?.reason) {
        setReasonError(err.fieldErrors.reason);
        document.getElementById(reasonId)?.focus();
        setBusy(null);
      } else {
        failed(err, "reject", "Couldn’t reject this application. Try again.");
      }
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {rejecting && (
        <MessageField
          id={reasonId}
          label="Reason (shown to the applicant)"
          value={reason}
          onChange={(value) => {
            setReason(value);
            if (reasonError) setReasonError(null);
          }}
          error={reasonError}
          rows={2}
        />
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      {expired && (
        <AdminSessionExpired
          then={expired === "approve" ? "approve this application" : "confirm the rejection"}
          withForm={reauthOwner === id}
          onSignedIn={() => {
            pendingFocus.current = expired === "approve" || !rejecting ? approveId : rejectConfirmId;
            setExpired(null);
            onClaimReauth(null);
          }}
        />
      )}
      <div className="flex flex-col gap-2">
        {rejecting ? (
          <>
            <Button
              id={rejectConfirmId}
              variant="danger"
              className="min-h-12 w-full px-4 leading-[1.3] font-medium whitespace-nowrap"
              busy={busy !== null}
              onClick={reject}
            >
              {busy === "reject" ? "Rejecting…" : "Confirm rejection"}
            </Button>
            <Button
              variant="outline"
              className="min-h-12 w-full border px-4 leading-[1.3] font-medium whitespace-nowrap"
              busy={busy !== null}
              onClick={() => {
                pendingFocus.current = rejectOpenId;
                setRejecting(false);
                setReasonError(null);
              }}
            >
              Cancel
            </Button>
          </>
        ) : (
          <>
            <Button
              id={approveId}
              variant="signal"
              className="min-h-12 w-full px-4 leading-[1.3] font-medium whitespace-nowrap"
              busy={busy !== null}
              onClick={approve}
            >
              {busy === "approve" ? "Approving…" : "Approve"}
            </Button>
            <Button
              id={rejectOpenId}
              variant="outline"
              className="min-h-12 w-full border px-4 leading-[1.3] font-medium whitespace-nowrap"
              busy={busy !== null}
              onClick={() => {
                clearErrors();
                pendingFocus.current = reasonId;
                setRejecting(true);
              }}
            >
              Reject with a reason
            </Button>
          </>
        )}
      </div>
      {!rejecting && (
        <p className="text-sm leading-[1.3] tracking-[-0.0075em] text-muted">
          Approving emails them.
        </p>
      )}
    </div>
  );
}

/** What an admin can take off an organiser's public profile, each with its own words and route. */
const REMOVABLE = {
  video: {
    open: "Remove video…",
    confirm: "Remove video",
    question: (name: string) => `Remove ${name}’s featured video?`,
    done: (name: string) => `Removed ${name}’s featured video.`,
    failed: "Couldn’t remove the video. Try again.",
    request: (id: string, reason: string, getToken: GetToken) => adminRemoveFeaturedVideo(id, reason, getToken),
  },
  logo: {
    open: "Remove logo…",
    confirm: "Remove logo",
    question: (name: string) => `Remove ${name}’s logo?`,
    done: (name: string) => `Removed ${name}’s logo.`,
    failed: "Couldn’t remove the logo. Try again.",
    request: (id: string, reason: string, getToken: GetToken) => adminRemoveOrganiserLogo(id, reason, getToken),
  },
  cover: {
    open: "Remove cover…",
    confirm: "Remove cover",
    question: (name: string) => `Remove ${name}’s cover photo?`,
    done: (name: string) => `Removed ${name}’s cover photo.`,
    failed: "Couldn’t remove the cover photo. Try again.",
    request: (id: string, reason: string, getToken: GetToken) => adminRemoveOrganiserCover(id, reason, getToken),
  },
  customTags: {
    open: "Remove own words…",
    confirm: "Remove own words",
    question: (name: string) => `Remove ${name}’s own words?`,
    done: (name: string) => `Removed ${name}’s own words.`,
    failed: "Couldn’t remove the own words. Try again.",
    request: (id: string, reason: string, getToken: GetToken) => adminRemoveOrganiserTags(id, reason, getToken),
  },
} as const;

/**
 * "Remove video…" / "Remove logo…" / "Remove cover…" / "Remove own words…": a reason (required, up to 500
 * characters, as for a suspension; logged on the organiser's log as an edit
 * by the Sheltüh team; the organiser isn't emailed), then Remove. The public
 * profile (and, for a logo, their event pages) stop showing it at once.
 * Only one change to the organiser's record is sent at a time (`lock`): while
 * another is in flight, Remove waits. After a removal the form closes, even
 * if the returned record still has something to remove (the organiser added
 * it again meanwhile).
 */
function RemoveContent({
  kind,
  item,
  getToken,
  onUpdated,
  lock,
}: {
  kind: keyof typeof REMOVABLE;
  item: AdminOrganiserRecord;
  getToken: GetToken;
  onUpdated: (item: AdminOrganiserRecord, message: string) => void;
  lock: RecordActionLock;
}) {
  const id = item.organiserId;
  const copy = REMOVABLE[kind];
  const openId = `remove-${kind}-open-${id}`;
  const reasonId = `remove-${kind}-reason-${id}`;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = lock.inFlight === kind;
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingFocus.current) return;
    const element = document.getElementById(pendingFocus.current);
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  });

  async function remove() {
    if (lock.inFlight) return;
    setError(null);
    const invalid = validateMessage(reason, { label: "Reasons", max: SUSPEND_REASON_MAX, empty: "Enter a reason." });
    setReasonError(invalid);
    if (invalid) {
      document.getElementById(reasonId)?.focus();
      return;
    }
    if (!lock.claim(kind)) return;
    try {
      const record = await copy.request(id, reason.trim(), getToken);
      lock.release();
      setOpen(false);
      setReason("");
      // The list announces it and focuses the organiser's heading.
      onUpdated(record, copy.done(item.displayName));
    } catch (err) {
      lock.release();
      if (err instanceof ApiError && err.fieldErrors?.reason) {
        setReasonError(err.fieldErrors.reason);
        document.getElementById(reasonId)?.focus();
      } else {
        setError(actionErrorText(err, copy.failed));
      }
    }
  }

  if (!open) {
    return (
      <Button
        id={openId}
        variant="outline"
        size="sm"
        className="min-h-11"
        onClick={() => {
          pendingFocus.current = reasonId;
          setOpen(true);
        }}
      >
        {copy.open}
      </Button>
    );
  }

  return (
    <div
      role="group"
      aria-labelledby={`${openId}-title`}
      className="flex w-full flex-col gap-3 border-l-2 border-foreground pl-4"
    >
      <p id={`${openId}-title`} className="text-sm font-semibold">
        {copy.question(item.displayName)}
      </p>
      <MessageField
        id={reasonId}
        label="Reason (kept on their log)"
        value={reason}
        onChange={(value) => {
          setReason(value);
          if (reasonError) setReasonError(null);
        }}
        error={reasonError}
        rows={2}
        max={SUSPEND_REASON_MAX}
      />
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
      <div className="flex flex-wrap gap-2">
        {/* Busy while this removal, or another change to the record, is in flight. */}
        <Button variant="danger" size="sm" className="min-h-11" busy={lock.inFlight !== null} onClick={remove}>
          {busy ? "Removing…" : copy.confirm}
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="min-h-11"
          busy={busy}
          onClick={() => {
            setOpen(false);
            setReasonError(null);
            setError(null);
            pendingFocus.current = openId;
          }}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * Whether this organiser's events are checked before they go live (POST
 * /api/admin/organisers/{id}/event-review): off, their publishes go live at
 * once; on, they go to the review queue. Turning it on or off asks for a
 * reason (required, up to 500 characters, kept on their log; the organiser
 * isn't emailed). Read-only where the list can't update the record in place.
 * Waits, like the removals, while another change to the record is in flight.
 */
function EventReviewSwitch({
  item,
  getToken,
  onUpdated,
  lock,
}: {
  item: AdminOrganiserRecord;
  getToken: GetToken;
  onUpdated?: (item: AdminOrganiserRecord, message: string) => void;
  lock: RecordActionLock;
}) {
  const id = item.organiserId;
  const on = item.eventReviewRequired === true;
  const openId = `event-review-open-${id}`;
  const reasonId = `event-review-reason-${id}`;
  const questionId = `event-review-question-${id}`;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = lock.inFlight === "eventReview";
  const pendingFocus = useRef<string | null>(null);

  useEffect(() => {
    if (!pendingFocus.current) return;
    const element = document.getElementById(pendingFocus.current);
    if (!element) return;
    pendingFocus.current = null;
    element.focus();
  });

  async function save() {
    if (lock.inFlight || !onUpdated) return;
    setError(null);
    const invalid = validateMessage(reason, { label: "Reasons", max: SUSPEND_REASON_MAX, empty: "Enter a reason." });
    setReasonError(invalid);
    if (invalid) {
      document.getElementById(reasonId)?.focus();
      return;
    }
    if (!lock.claim("eventReview")) return;
    try {
      const record = await adminSetEventReviewRequired(id, !on, reason.trim(), getToken);
      lock.release();
      setOpen(false);
      setReason("");
      // The list announces it and focuses the organiser's heading (as for a removed logo).
      onUpdated(
        record,
        record.eventReviewRequired
          ? `${item.displayName}’s events now come to you for review before they go live.`
          : `${item.displayName}’s events now go live when they publish them.`,
      );
    } catch (err) {
      if (err instanceof ApiError && err.fieldErrors?.reason) {
        setReasonError(err.fieldErrors.reason);
        document.getElementById(reasonId)?.focus();
      } else {
        setError(actionErrorText(err, "Couldn’t change this setting. Try again."));
      }
      lock.release();
    }
  }

  return (
    <div className="flex flex-col items-start gap-3 border-t border-surface-border pt-4" data-event-review={on ? "on" : "off"}>
      <p className="text-sm">
        <span className="text-muted">Their events: </span>
        {on ? (
          <span className="font-semibold">come to you for review before they go live</span>
        ) : (
          "go live when they publish them"
        )}
      </p>
      {onUpdated && !open && (
        <Button
          id={openId}
          variant="outline"
          size="sm"
          className="min-h-11"
          onClick={() => {
            setError(null);
            pendingFocus.current = reasonId;
            setOpen(true);
          }}
        >
          {on ? "Stop reviewing their events first…" : "Review this organiser’s events before they go live…"}
        </Button>
      )}
      {onUpdated && open && (
        <div role="group" aria-labelledby={questionId} className="flex w-full flex-col gap-3 border-l-2 border-foreground pl-4">
          <p id={questionId} className="text-sm font-semibold">
            {on
              ? `Let ${item.displayName}’s events go live when they publish them?`
              : `Review ${item.displayName}’s events before they go live? Their next publishes come to you in Waiting for review; what’s already live stays live.`}
          </p>
          <MessageField
            id={reasonId}
            label="Reason (kept on their log)"
            value={reason}
            onChange={(value) => {
              setReason(value);
              if (reasonError) setReasonError(null);
            }}
            error={reasonError}
            rows={2}
            max={SUSPEND_REASON_MAX}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="solid" size="sm" className="min-h-11" busy={lock.inFlight !== null} onClick={save}>
              {busy ? "Saving…" : on ? "Stop reviewing first" : "Review their events"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="min-h-11"
              busy={busy}
              onClick={() => {
                setOpen(false);
                setReasonError(null);
                setError(null);
                pendingFocus.current = openId;
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
      {error && (
        <Notice tone="danger" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}
