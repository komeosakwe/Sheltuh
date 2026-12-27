"use client";

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import DemoNotice from "@/components/DemoNotice";
import { Button, ButtonLink, type ButtonSize } from "@/components/ui/Button";
import ActionErrorNotice from "@/components/whos-going/ActionErrorNotice";
import { SESSION_EXPIRED_MESSAGE } from "@/components/whos-going/shared";
import { ApiError, isApiConfigured } from "@/lib/api/client";
import { followOrganiser, getFollowStatus, unfollowOrganiser } from "@/lib/api/follows";
import { track } from "@/lib/analytics";
import type { FollowStatus } from "@/lib/api/types";
import { SessionExpiredError } from "@/lib/auth/AuthContext";
import { useOptionalAuth } from "@/lib/auth/useOptionalAuth";
import { organiserProfilePath } from "@/lib/organiser-profile";
import { withNext } from "@/lib/safe-next-path";

type Load = { status: "loading" } | { status: "ready"; follow: FollowStatus } | { status: "hidden" };

function errorMessage(err: unknown): string {
  if (err instanceof SessionExpiredError || (err instanceof ApiError && err.status === 401)) return SESSION_EXPIRED_MESSAGE;
  // 403 "verify your email", 400 your own organiser, 409 500 follows, 429: the API's words.
  if (err instanceof ApiError && (err.status === 0 || (err.status >= 400 && err.status < 500))) return err.message;
  return "Couldn’t update that. Try again.";
}

/** The profile's Follow, in every state: 44px, filling the row beside Share, but no narrower than 10rem (at large text Share wraps under it). */
const PROFILE_BUTTON = "min-h-11 min-w-0 grow basis-40 px-4";
const PROFILE_ROW = "relative flex w-full flex-wrap gap-2 sm:max-w-md";

/** Holds the profile's Follow's place while the session loads, so nothing moves when it arrives. */
function FollowPlaceholder() {
  return <span aria-hidden="true" data-follow-placeholder="" className={`rounded-control bg-surface ${PROFILE_BUTTON}`} />;
}

/** The profile's Follow and Share while the profile itself loads (OrganiserProfileSkeleton). */
export function FollowRowPlaceholder() {
  return (
    <div className={PROFILE_ROW}>
      <FollowPlaceholder />
      {/* As wide as Share on this device: its icon, gap, padding and widest label ("Copied"), unseen. */}
      <span
        aria-hidden="true"
        className="label-button inline-flex min-h-11 shrink-0 items-center gap-2 rounded-control border-control border-transparent bg-surface px-3"
      >
        <span className="size-4 shrink-0" />
        <span className="invisible">Copied</span>
      </span>
    </div>
  );
}

/**
 * Follow an organiser (docs/architecture.md, "Following organisers"), with the
 * choice of an email when they announce a new event (unticked until they tick
 * it: consent under the Spam Act, so the request always says which; changeable
 * while following; every such email can be unsubscribed from at
 * /following/unsubscribe). Signed out: a link to sign in that comes back here.
 * Nobody sees who follows whom. In the demo (no API): an unavailable Follow,
 * still focusable, described by a note, and no request.
 *
 * `look="card"` (the event page's Organiser card): a black toggle ("Follow",
 * aria-pressed: on, it's the outline with a check) with the email choice under
 * it.
 *
 * `look="profile"` (the organiser's own page, as the owner drew it, Dec 2026):
 * orange, the page's one primary action, filling the row beside `beside`
 * (Share). Following, it's light grey and reads "✓ Following ⌄": it opens a
 * small panel under the row with the email choice and Unfollow. While the
 * session loads, an empty box holds its place.
 */
export default function FollowButton({
  organiserId,
  organiserName,
  returnTo = organiserProfilePath(organiserId),
  look = "card",
  size = look === "profile" ? "md" : "lg",
  beside,
}: {
  organiserId: string;
  organiserName: string;
  /** Where signing in (and a session-expired notice) comes back to: the organiser's profile by default. */
  returnTo?: string;
  size?: ButtonSize;
  look?: "card" | "profile";
  /** Shown in a row beside the button (the event page's Organiser card: View profile), whatever its state. */
  beside?: ReactNode;
}) {
  const profile = look === "profile";
  const auth = useOptionalAuth();
  const signedIn = auth?.status === "signed-in";
  const getToken = signedIn ? auth.getAccessToken : undefined;
  const [result, setResult] = useState<{ organiserId: string; load: Load } | null>(null);
  // Unticked until the member chooses it (Spam Act 2003: emails need their consent), and always sent explicitly.
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState<"follow" | "notify" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const demoNoteId = useId();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // Full width on phones on its own; beside something, as wide as its words.
  const width = profile ? PROFILE_BUTTON : beside ? "" : "w-full sm:w-auto";
  // The button, with `beside` next to it when there is one.
  const row = (button: ReactNode) =>
    beside ? (
      <div className={profile ? PROFILE_ROW : "flex w-full flex-wrap items-center gap-2"}>
        {button}
        {beside}
      </div>
    ) : (
      button
    );

  useEffect(() => {
    if (!getToken || !isApiConfigured) return;
    let cancelled = false;
    getFollowStatus(organiserId, getToken).then(
      (follow) => {
        if (cancelled) return;
        setResult({ organiserId, load: { status: "ready", follow } });
        if (follow.following) setNotify(follow.notifyNewEvents);
      },
      (err: unknown) => {
        if (cancelled) return;
        // Not (or no longer) an organiser you can follow: no button. Anything else: offer it anyway.
        if (err instanceof ApiError && err.status === 404) setResult({ organiserId, load: { status: "hidden" } });
        else setResult({ organiserId, load: { status: "ready", follow: { following: false, notifyNewEvents: false } } });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [organiserId, getToken]);

  // The panel comes into view as it opens; a press anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    document.getElementById(panelId)?.scrollIntoView?.({ block: "nearest" });
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open, panelId]);

  if (!isApiConfigured) {
    return (
      <div className="flex flex-col items-start gap-3">
        {/* aria-disabled, not disabled: it stays in the tab order, so the note is heard with it. */}
        {row(
          <Button variant={profile ? "signal" : "solid"} size={size} aria-disabled="true" aria-describedby={demoNoteId} className={width}>
            <span>
              Follow <span className="sr-only">{organiserName}</span>
            </span>
          </Button>,
        )}
        <div id={demoNoteId}>
          <DemoNotice>Not available in this demo.</DemoNotice>
        </div>
      </div>
    );
  }

  if (!auth || auth.status === "loading") {
    if (!beside) return null;
    return row(profile ? <FollowPlaceholder /> : null);
  }

  if (!signedIn || !getToken) {
    return row(
      <ButtonLink href={withNext("/login", returnTo)} variant={profile ? "signal" : "outline"} size={size} className={width}>
        Sign in to follow
      </ButtonLink>,
    );
  }

  const load: Load = result?.organiserId === organiserId ? result.load : { status: "loading" };
  if (load.status === "hidden") return beside ? row(null) : null;
  const following = load.status === "ready" && load.follow.following;

  function settle(follow: FollowStatus) {
    setResult({ organiserId, load: { status: "ready", follow } });
  }

  async function toggle() {
    if (busy || load.status !== "ready" || !getToken) return;
    setError(null);
    setBusy("follow");
    try {
      if (following) {
        await unfollowOrganiser(organiserId, getToken);
        // The profile's email choice is only shown while following: following again must start from no emails.
        if (profile) setNotify(false);
        settle({ following: false, notifyNewEvents: false });
        setAnnouncement(`You’ve unfollowed ${organiserName}.`);
      } else {
        const follow = await followOrganiser(organiserId, { notifyNewEvents: notify }, getToken);
        track("organiser_followed", { organiser_id: organiserId });
        settle(follow);
        setAnnouncement(
          follow.notifyNewEvents
            ? `You’re following ${organiserName}. We’ll email you when they announce a new event.`
            : `You’re following ${organiserName}. Their new events show on your home page.`,
        );
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  async function changeNotify(next: boolean) {
    setNotify(next);
    setError(null);
    if (!following || !getToken) return;
    setBusy("notify");
    try {
      const follow = await followOrganiser(organiserId, { notifyNewEvents: next }, getToken);
      settle(follow);
      setNotify(follow.notifyNewEvents);
      setAnnouncement(follow.notifyNewEvents ? "New-event emails on." : "New-event emails off.");
    } catch (err) {
      setNotify(!next);
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  }

  const emailChoice = (
    <label className="flex min-h-11 items-center gap-3 text-sm">
      <input
        type="checkbox"
        checked={notify}
        disabled={load.status !== "ready"}
        aria-disabled={busy === "notify" ? true : undefined}
        onChange={(e) => {
          if (busy !== "notify") void changeNotify(e.target.checked);
        }}
        className="size-5 shrink-0"
      />
      Email me when they announce a new event
    </label>
  );

  function closePanel() {
    setOpen(false);
    buttonRef.current?.focus();
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    closePanel();
  }

  // Tabbing out closes it. Not when focus goes to an element around it (a press on the panel in Safari: see ShareButton).
  function onMenuBlur(event: FocusEvent<HTMLDivElement>) {
    const next = event.relatedTarget;
    if (open && next instanceof Node && !event.currentTarget.contains(next) && !next.contains(event.currentTarget)) {
      setOpen(false);
    }
  }

  // One button whether following or not, so it keeps keyboard focus as it changes.
  const profileButton = (
    <div ref={menuRef} className="contents" onKeyDown={onMenuKeyDown} onBlur={onMenuBlur}>
      <Button
        ref={buttonRef}
        variant={following ? "quiet" : "signal"}
        size={size}
        aria-expanded={following ? open : undefined}
        aria-controls={following && open ? panelId : undefined}
        busy={busy === "follow" || load.status === "loading"}
        onClick={following ? () => setOpen(!open) : toggle}
        className={width}
      >
        {following && (
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M2 8.5l4 4L14 4" />
          </svg>
        )}
        <span>
          {following ? "Following" : "Follow"} <span className="sr-only">{organiserName}</span>
        </span>
        {following && (
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className={`size-4 shrink-0 ${open ? "rotate-180" : ""}`.trim()}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <path d="M3 5.5l5 5 5-5" />
          </svg>
        )}
      </Button>
      {following && open && (
        <div
          id={panelId}
          role="group"
          aria-label={`Following ${organiserName}`}
          className="absolute inset-x-0 top-full z-30 mt-2 flex scroll-mb-4 flex-col rounded-control border border-foreground bg-card px-3 py-2 text-foreground"
        >
          {emailChoice}
          <button
            type="button"
            onClick={() => {
              closePanel();
              void toggle();
            }}
            className="flex min-h-11 items-center text-left text-sm font-semibold underline-offset-4 hover:underline focus-visible:underline"
          >
            Unfollow
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col items-start gap-3" aria-busy={load.status === "loading" ? true : undefined}>
      {row(
        profile ? (
          profileButton
        ) : (
          <Button
            variant={following ? "outline" : "solid"}
            size={size}
            aria-pressed={following}
            busy={busy === "follow" || load.status === "loading"}
            onClick={toggle}
            className={width}
          >
            {/* A toggle keeps one name; aria-pressed says whether it's on. The space outside the hidden
                suffix, so the name keeps it ("Follow Static Collective"). On: a check, not colour alone. */}
            {following && (
              <svg aria-hidden="true" viewBox="0 0 16 16" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 8.5l3.5 3.5L13 4.5" />
              </svg>
            )}
            <span>
              Follow <span className="sr-only">{organiserName}</span>
            </span>
          </Button>
        ),
      )}
      {!profile && emailChoice}
      {error && <ActionErrorNotice message={error} returnTo={returnTo} />}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
