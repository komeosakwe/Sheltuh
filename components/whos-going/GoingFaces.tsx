"use client";

import Link from "next/link";
import MemberAvatar from "@/components/members/MemberAvatar";
import { memberHref } from "./NameList";
import InitialsAvatar from "@/components/ui/InitialsAvatar";
import type { GetToken } from "@/lib/api/client";
import type { GoingAttendee } from "@/lib/api/types";

/** The collapsed preview shows at most this many faces (docs/design/mobile-redesign.md §6.4.2). */
export const FACES_MAX = 5;

/**
 * Who's Going's compact preview: up to five overlapping avatars, the
 * viewer's own (orange "you") first when they're going, then the first
 * people loaded. Only ever drawn from the names the API already sent this
 * viewer (or the demo's samples), never invented. A photo shows only for a
 * member with a visible profile who has one (`profileId` and `hasAvatar`),
 * fetched with the bearer token by MemberAvatar; everyone else is initials.
 * A face whose member made their profile visible (`profileId`) links to that
 * profile (owner request), named "{name}'s profile"; every other face is
 * decorative (aria-hidden): the count and the list carry the meaning (and,
 * when there's no count, the panel's screen-reader line: `facesSummary`).
 * Rounded squares, as the app draws them (owner, 21 Dec 2026). They overlap by 4px (in the panel and
 * the row alike), so two-letter initials stay readable.
 */
export default function GoingFaces({
  attendees,
  youName,
  getToken,
  max = FACES_MAX,
  arriving = false,
}: {
  attendees: GoingAttendee[];
  /** The viewer's display name when they're going. */
  youName?: string;
  /** Live, signed-in only: fetches profile photos. Without it, initials. */
  getToken?: GetToken;
  /** At most this many faces, the viewer's own included (facesShown). */
  max?: number;
  /**
   * The viewer has just said they're going (not: was already going when it loaded): their square slides in at the
   * front and the others move along one place (docs/design/motion.md, "I'm going"; reduced motion: their square fades
   * in, nothing moves).
   */
  arriving?: boolean;
}) {
  const others = attendees.slice(0, Math.max(0, youName !== undefined ? max - 1 : max));
  if (others.length === 0 && youName === undefined) return null;
  const ring = "rounded-dot ring-2 ring-background";
  const focusRing = "focus-visible:outline-foreground";
  return (
    <span data-going-faces="" className="flex shrink-0">
      {youName !== undefined && (
        <span aria-hidden="true" data-going-you="" className={`flex ${ring} ${arriving ? "going-you-in" : ""}`.trim()}>
          <InitialsAvatar name={youName} you size="md" shape="square" />
        </span>
      )}
      {others.map((attendee, index) => {
        const overlap = index > 0 || youName !== undefined ? "-ml-1" : "";
        const shift = arriving && youName !== undefined ? "going-shift" : "";
        const className = `relative flex ${ring} ${overlap} ${shift}`.replace(/\s+/g, " ").trim();
        const avatar = (
          <MemberAvatar
            name={attendee.displayName}
            index={index}
            url={attendee.profileId && attendee.hasAvatar ? attendee.avatarThumbUrl : undefined}
            getToken={getToken}
            size="md"
            shape="rounded"
          />
        );
        return attendee.profileId ? (
          <Link
            key={attendee.attendeeId}
            href={memberHref(attendee.profileId)}
            data-going-face=""
            aria-label={`${attendee.displayName}’s profile`}
            className={`${className} hover:z-10 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 ${focusRing}`}
          >
            {avatar}
          </Link>
        ) : (
          <span key={attendee.attendeeId} data-going-face="" aria-hidden="true" className={className}>
            {avatar}
          </span>
        );
      })}
    </span>
  );
}

/** How many faces GoingFaces draws for these people (the viewer's own included), at most `max`. */
export function facesShown(attendees: GoingAttendee[], youName: string | undefined, max = FACES_MAX): number {
  const you = youName !== undefined ? 1 : 0;
  return Math.min(max, you + attendees.length);
}

/**
 * Whether the row of squares got wider when the viewer joined (one more face, past `tiles` squares of filler), so
 * what's beside it (the count) moves along with the faces. `tiles`: the row's filler (GOING_TILES), 0 for none.
 */
export function stackGrew(attendees: GoingAttendee[], tiles: number, max = FACES_MAX): boolean {
  const before = Math.max(facesShown(attendees, undefined, max), tiles);
  const after = Math.max(facesShown(attendees, "", max), tiles);
  return after > before;
}

/**
 * What the faces show, for screen readers, where no count is shown (fewer
 * than three going, so the faces are all a sighted viewer gets): the same
 * names, in the same order, that this viewer was already sent. Never a number.
 * (The event page's Who's going row says "You’re going" first, then othersGoingSummary.)
 */
export function facesSummary(attendees: GoingAttendee[], youName?: string): string {
  const names = [
    ...(youName !== undefined ? ["you"] : []),
    ...attendees.slice(0, youName !== undefined ? FACES_MAX - 1 : FACES_MAX).map((a) => a.displayName),
  ];
  if (names.length === 0) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  // Names like "Mia T." already end the sentence.
  return `Going: ${list}${list.endsWith(".") ? "" : "."}`;
}

/**
 * The other faces beside the viewer's own, for screen readers, after "You’re going" (the event page's Who's
 * going row, where no count is shown): "Also going: Mia T. and Sam." Empty with nobody else to name.
 */
export function othersGoingSummary(attendees: GoingAttendee[]): string {
  const names = attendees.slice(0, FACES_MAX - 1).map((a) => a.displayName);
  if (names.length === 0) return "";
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Also going: ${list}${list.endsWith(".") ? "" : "."}`;
}
