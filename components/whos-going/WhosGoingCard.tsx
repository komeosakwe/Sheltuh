"use client";

import { useId, type MouseEvent } from "react";
import { buttonClass, ButtonLink } from "@/components/ui/Button";
import GoingFillerTiles from "@/components/ui/GoingTiles";
import { GOING_EMPTY_LABEL, GOING_FILLER, GOING_YOU_LABEL, type GoingFiller, type GoingFillerSource } from "@/lib/going-display";
import { withNext } from "@/lib/safe-next-path";
import GoingFaces, { FACES_MAX, facesShown, facesSummary, othersGoingSummary } from "./GoingFaces";
import { COUNT_THRESHOLD, useWhosGoing, type GoingData } from "./WhosGoingProvider";

/** The viewer's own name when they're shown as going (a suspended member never is), as the panel works it out. */
function youNameOf(data: GoingData): string | undefined {
  const viewer = data.viewer.kind === "signed-in" ? data.viewer : null;
  if (!viewer || viewer.profile?.suspended || !viewer.me.going) return undefined;
  return viewer.profile?.displayName ?? viewer.self?.displayName ?? "";
}

/** A signed-in member the server says could add themselves, and hasn't: the row's button is "I'm going" for them. */
function canOptIn(data: GoingData): boolean {
  const viewer = data.viewer.kind === "signed-in" ? data.viewer : null;
  return Boolean(viewer && !viewer.profile?.suspended && viewer.me.eligible && !viewer.me.going);
}

/** Who sees them, for when "I'm going" lists them in one press: the full wording (ConsentCopy) is further down. Keep the two in step. */
const ONE_PRESS_LINE = "Signed-in members will see your display name. Others going can send you a message request.";

/**
 * The Who's going row under the facts: up to five rounded square faces (as the app draws them, owner 21 Dec
 * 2026) and "{N} going", nothing else: a plain row on the page, no panel, fill or link (owner, 24 Dec 2026). The
 * names are in the Who's Going panel further down (#whos-going). The one action is "I'm going", for a signed-in
 * member who can add themselves and hasn't (`me.eligible`, not going): it presses the panel's own opt-in control, so
 * it's one tap with a profile, and the short form without. Signed out, when no ticket is needed, it goes to sign in
 * and back to the panel.
 *
 * Only what WhosGoingProvider already holds, so nothing is invented: the count is the API's thresholded
 * one (none under three), and the faces are the names this viewer was already sent (signed-in members;
 * the demo's samples), the viewer's own first when they're going (GoingFaces: a photo only for a member
 * with a visible profile, linked to it; initials otherwise). Signed out, the API sends no names, so it's
 * the count alone. Never empty (owner, 21 Dec 2026): the faces are filled out to three squares with the
 * filler (GOING_FILLER: the event's own brand squares, photo or host, never invented people), and with no
 * count to show (fewer than three going) the words are "Who’s going?" ("You’re going" when the viewer
 * is), never "0 going". The region is named "Who’s going:" (sr-only) and its visible first line
 * (aria-labelledby: "Who’s going: 42 going", "Who’s going: You’re going"), or "Who’s going?" alone, never twice. Hidden while loading, on a load error (the panel says so, with Try again), and when the list is closed (ended,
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
  const labelId = useId();
  const kindId = useId();
  const onePressId = useId();
  if (state.status !== "ready") return null;
  const data = state.data;
  if (data.closed) return null;
  const countShown = !data.countHidden && data.count >= COUNT_THRESHOLD;
  const optIn = canOptIn(data);
  // With a profile the press itself adds them; without one it opens the form, which has the full wording.
  const onePress = optIn && data.viewer.kind === "signed-in" && data.viewer.me.hasProfile && data.viewer.profile !== null;
  const signInFirst = mode === "live" && data.viewer.kind === "signed-out" && !data.needsTicket;

  const youName = youNameOf(data);
  const you = youName !== undefined;
  const attendees = data.attendees ?? [];
  const faces = facesShown(attendees, youName, FACES_MAX);
  // The faces are hidden from screen readers; with no count beside them, say who they are: after "You’re going",
  // the others ("Also going: …"); otherwise everyone ("Going: …"). Nothing with only the viewer's own square.
  const facesLine = you ? othersGoingSummary(attendees) : facesSummary(attendees);

  return (
    <section
      // What it is, then its visible first line ("Who’s going: 42 going"); "Who’s going?" alone says both.
      aria-labelledby={countShown || youName !== undefined ? `${kindId} ${labelId}` : labelId}
      data-whos-going-card=""
      className={`flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 ${className}`.trim()}
    >
      <span id={kindId} className="sr-only">
        Who&rsquo;s going:
      </span>
      <span data-going-stack="" className="flex shrink-0">
        <GoingFaces
          attendees={attendees}
          youName={youName}
          getToken={mode === "live" ? getToken : undefined}
          max={FACES_MAX}
        />
        <GoingFillerTiles
          filler={filler}
          source={source}
          from={faces}
          size="row"
          ring="ring-2 ring-background"
          // The viewer's orange square is the last face (they're first, with nobody after them): the filler starts
          // on another colour.
          afterYou={you && faces === 1}
        />
      </span>
      <div className="grow-999">
        {countShown ? (
          <p data-going-count="" className="body-m font-semibold tabular-nums">
            <span id={labelId}>
              {data.count} going{mode === "demo" ? " (sample)" : ""}
            </span>
            {/* Their own square is hidden from screen readers with the rest: the count says they're among them. */}
            {you && <span className="sr-only">, including you</span>}
          </p>
        ) : (
          <p data-going-empty="" className="body-m font-semibold">
            <span id={labelId}>{you ? GOING_YOU_LABEL : GOING_EMPTY_LABEL}</span>
            {facesLine && <span className="sr-only"> {facesLine}</span>}
          </p>
        )}
      </div>
      {optIn && (
        // The panel's own button, further down, where the list, the form or what went wrong then shows.
        // Beside the words; on the narrowest phones with a full row of faces, under them at the whole width.
        <a
          href="#whos-going"
          onClick={pressOptIn}
          aria-describedby={onePress ? onePressId : undefined}
          className={buttonClass("outline", "md", "grow")}
        >
          I&rsquo;m going
        </a>
      )}
      {onePress && (
        <p id={onePressId} className="basis-full text-sm text-muted">
          {ONE_PRESS_LINE}
        </p>
      )}
      {signInFirst && (
        <ButtonLink variant="outline" size="md" href={withNext("/login", `/events/${event.slug}#whos-going`)} className="grow">
          I&rsquo;m going
        </ButtonLink>
      )}
    </section>
  );
}

/** "I'm going": goes to the panel's opt-in control (data-opt-in) and presses it; the link's own jump otherwise. */
function pressOptIn(event: MouseEvent<HTMLAnchorElement>) {
  const control = document.querySelector<HTMLElement>("#whos-going [data-opt-in]");
  if (!control) return;
  event.preventDefault();
  control.focus();
  control.scrollIntoView?.({ block: "center" });
  control.click();
}
