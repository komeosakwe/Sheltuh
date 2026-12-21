"use client";

import type { MouseEvent } from "react";
import { buttonClass } from "@/components/ui/Button";
import GoingFillerTiles from "@/components/ui/GoingTiles";
import { GOING_FILLER, GOING_YOU_LABEL, goingEmptyLabel, type GoingFiller, type GoingFillerSource } from "@/lib/going-display";
import GoingFaces, { FACES_MAX, facesShown, facesSummary } from "./GoingFaces";
import { COUNT_THRESHOLD, useWhosGoing, type GoingData } from "./WhosGoingProvider";

/** The viewer's own name when they're shown as going (a suspended member never is), as the panel works it out. */
function youNameOf(data: GoingData): string | undefined {
  const viewer = data.viewer.kind === "signed-in" ? data.viewer : null;
  if (!viewer || viewer.profile?.suspended || !viewer.me.going) return undefined;
  return viewer.profile?.displayName ?? viewer.self?.displayName ?? "";
}

/** A signed-in ticket holder who could add themselves and hasn't: the row's button is "I'm going" for them. */
function canOptIn(data: GoingData): boolean {
  const viewer = data.viewer.kind === "signed-in" ? data.viewer : null;
  return Boolean(viewer && !viewer.profile?.suspended && viewer.me.eligible && !viewer.me.going);
}

/**
 * The Who's going row under the organiser (the owner's event mock): a cream panel with up to five rounded
 * square faces (as the app draws them, owner 21 Dec 2026), "{N} going", "Ticket holders opt in", and one
 * secondary button to the Who's Going panel further
 * down (#whos-going), where the existing opt-in is. "I'm going" for a signed-in ticket holder who can add
 * themselves and hasn't (`me.eligible`, not going), which focuses the opt-in control itself; "See who's
 * going" signed out (the panel's sign-in), "View attendees" for everyone else.
 *
 * Only what WhosGoingProvider already holds, so nothing is invented: the count is the API's thresholded
 * one (none under three), and the faces are the names this viewer was already sent (signed-in members;
 * the demo's samples), the viewer's own first when they're going (GoingFaces: a photo only for a member
 * with a visible profile, linked to it; initials otherwise). Signed out, the API sends no names, so it's
 * the count alone. Never empty (owner, 21 Dec 2026): the faces are filled out to three squares with the
 * filler (GOING_FILLER: the event's own brand squares, photo or host, never invented people), and with no
 * count to show (fewer than three going) the words are "Who’s going?" ("You’re going" when the viewer
 * is, or `photo`'s "Be the first" when this viewer is shown nobody), never "0 going". Hidden while
 * loading, on a load error (the panel says so, with Try again), and when the list is closed (ended,
 * switched off, external). A demo count is labelled as a sample.
 */
export default function WhosGoingCard({
  source,
  filler = GOING_FILLER,
  className = "",
}: {
  /** The event's own photo and host, for the filler squares. */
  source: GoingFillerSource;
  filler?: GoingFiller;
  className?: string;
}) {
  const { mode, event, state, getToken } = useWhosGoing();
  if (state.status !== "ready") return null;
  const data = state.data;
  if (data.closed) return null;
  const countShown = !data.countHidden && data.count >= COUNT_THRESHOLD;
  const optIn = canOptIn(data);

  const youName = youNameOf(data);
  const attendees = data.attendees ?? [];
  const faces = facesShown(attendees, youName, FACES_MAX);
  // The rules' Secondary button M (48px at every width, Round 2). Content-wide beside the words; the whole width
  // once it wraps under them (the words take the row's free space first).
  const action = buttonClass("outline", "md", "grow");
  // Signed out, the panel's way in is signing in to see the names; signed in (or the demo's samples), the list itself.
  const viewLabel = data.viewer.kind === "signed-out" && mode === "live" ? "See who’s going" : "View attendees";

  return (
    <section
      aria-label="Who’s going?"
      data-whos-going-card=""
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-hover p-4 ${className}`.trim()}
    >
      <span data-going-stack="" className="flex shrink-0">
        <GoingFaces
          attendees={attendees}
          youName={youName}
          getToken={mode === "live" ? getToken : undefined}
          max={FACES_MAX}
          look="row"
        />
        <GoingFillerTiles filler={filler} source={source} from={faces} size="row" ring="ring-2 ring-hover" />
      </span>
      <div className="min-w-0 grow-999 basis-40">
        {countShown ? (
          <p data-going-count="" className="body-m font-semibold tabular-nums">
            {data.count} going{mode === "demo" ? " (sample)" : ""}
          </p>
        ) : (
          <p data-going-empty="" className="body-m font-semibold">
            {youName !== undefined ? GOING_YOU_LABEL : goingEmptyLabel(filler, faces > 0)}
            {/* The faces are hidden from screen readers; with no count beside them, say who they are (with only
                the viewer's own square, "You’re going" says it all). */}
            {faces > (youName !== undefined ? 1 : 0) && <span className="sr-only"> {facesSummary(attendees, youName)}</span>}
          </p>
        )}
        <p className="body-s text-muted">Ticket holders opt in</p>
      </div>
      {optIn ? (
        // Straight to the opt-in itself (Show me as going, or Add yourself) in the panel further down.
        <a href="#whos-going" onClick={focusOptIn} className={action}>
          I&rsquo;m going
        </a>
      ) : (
        <a href="#whos-going" aria-label={`${viewLabel} for ${event.title}`} className={action}>
          {viewLabel}
        </a>
      )}
    </section>
  );
}

/** "I'm going": focus moves to the panel's opt-in control (data-opt-in), not just the panel; the link's own jump otherwise. */
function focusOptIn(event: MouseEvent<HTMLAnchorElement>) {
  const control = document.querySelector<HTMLElement>("#whos-going [data-opt-in]");
  if (!control) return;
  event.preventDefault();
  control.focus();
  control.scrollIntoView?.({ block: "center" });
}
