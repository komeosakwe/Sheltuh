/**
 * The door's words on the phone: the web's (lib/check-in/door-words.ts, shared) for every result the web has,
 * the app's own for the Offline door's, and "this app" where the web says "this page".
 */
import {
  formatCheckedInAt,
  formatEventTime,
  formatSeatLine,
  resultAnnouncement,
  UNVERIFIED_DETAIL,
  type CheckInTicket,
  type DoorTone,
} from "~/shared";
import { toneOf, type AppDoorResult, type AppUnverifiedReason, type Sighting } from "./door-result";

export const HEADLINE: Record<DoorTone, string> = { admit: "Let in", refuse: "Don’t let in", hold: "Not verified" };

/**
 * A 401 on the phone: A1's session check, never a sign-out (the web's words say "Sign in again"). If the session
 * is still good, the same scan is sent again.
 */
export const SIGNED_OUT_DETAIL = "Sheltüh didn’t accept this sign-in. Nothing was marked. Check again: if it’s still good, the scan is sent again.";
export const SIGNED_OUT_SPOKEN = "Not verified. Don’t let in yet. Sheltüh didn’t accept this sign-in. Check again.";

/** The sign-in expired and couldn't be renewed: not Sheltüh out of reach, and not (yet) signed out. */
export const SIGN_IN_EXPIRED_DETAIL =
  "Your sign-in has expired and couldn’t be renewed. Nothing was marked. Check your connection, then check again: if the sign-in is good, the scan is sent again.";
export const SIGN_IN_EXPIRED_SPOKEN = "Not verified. Don’t let in yet. Your sign-in has expired and couldn’t be renewed. Check again.";
/** The same on the door's other screens, where there's no scan. */
export const SIGN_IN_EXPIRED = "Your sign-in has expired and couldn’t be renewed. Check your connection, then try again.";

/** "Checked in on this phone 4 sec ago." (the web's ownScanNote, in the app's word for it). */
export function ownScanNote(agoMs: number): string {
  return `Checked in on this phone ${Math.max(1, Math.round(agoMs / 1000))} sec ago.`;
}

/** For a server answer this build doesn't recognise (fail closed). */
export const UNKNOWN_OUTCOME_DETAIL = "Sheltüh sent an answer this app doesn’t recognise. Update the app, then check the code again.";

/** One line of a panel's details. */
export interface PanelLine {
  text: string;
  /** The ticket type, or the other event's name. */
  strong?: boolean;
  /** A seat, larger so staff can direct people (docs/design/seating.md §5.15). */
  large?: boolean;
  /** The same text in parts, some bold ("This ticket is for **Late Show**."). */
  parts?: { text: string; strong?: boolean }[];
}

export interface PanelCopy {
  headline: string;
  reason: string;
  lines: PanelLine[];
}

function ticketLines(ticket: CheckInTicket): PanelLine[] {
  return [
    { text: ticket.ticketTypeName, strong: true },
    { text: `Ticket ${ticket.ticketNumber} of ${ticket.ticketCount} · Code ends ${ticket.codeLast4}` },
    ...(ticket.seat ? [{ text: formatSeatLine(ticket.seat), large: true }] : []),
  ];
}

function unverifiedDetail(reason: AppUnverifiedReason): string {
  if (reason === "signed-out") return SIGNED_OUT_DETAIL;
  return reason === "sign-in-expired" ? SIGN_IN_EXPIRED_DETAIL : UNVERIFIED_DETAIL[reason];
}

const isoOf = (ms: number) => new Date(ms).toISOString();

/** "This phone let them in at 8:42 pm." */
function sightingLine(sighting: Sighting, timeZone: string): string {
  const at = formatEventTime(isoOf(sighting.at), timeZone);
  if (sighting.how === "queued") {
    return sighting.pending
      ? `Let in offline on this phone at ${at}. Sheltüh hasn’t checked it yet.`
      : `Let in offline on this phone at ${at}.`;
  }
  return sighting.how === "admitted" ? `Checked in on this phone at ${at}.` : `Refused on this phone at ${at}.`;
}

/** The panel's headline, reason and details (the web's ResultPanel, docs/design/check-in.md §5.A4). */
export function panelCopy(result: AppDoorResult, now: Date, timeZone: string): PanelCopy {
  const headline = HEADLINE[toneOf(result)];
  switch (result.kind) {
    case "foreign":
      return {
        headline,
        reason: "Not a Sheltüh ticket",
        lines: [{ text: "This QR code isn’t a Sheltüh ticket. Ask for the ticket email or the Sheltüh confirmation page." }],
      };
    case "unverified":
      return {
        headline,
        reason: "Don’t let in yet",
        lines: [{ text: unverifiedDetail(result.reason) }],
      };
    case "offline":
      return {
        headline: "Offline",
        reason: "Can’t verify",
        lines:
          result.problem === "full"
            ? [{ text: "Sheltüh can’t be reached, and this phone’s offline list is full (2,000). Don’t let anyone else in offline until it syncs." }]
            : result.problem === "save-failed"
              ? [{ text: "Sheltüh can’t be reached, and this phone couldn’t save the let-in. Don’t let in yet: try again, or check the code later." }]
              : [
                  {
                    text:
                      result.reason === "sign-in-expired"
                        ? "Your sign-in has expired and couldn’t be renewed, so this ticket can’t be checked. Nothing was marked."
                        : "Sheltüh can’t be reached, so this ticket can’t be checked. Nothing was marked.",
                  },
                  { text: "If you let them in, Sheltüh checks the ticket when this phone is back online and flags it if it wasn’t valid." },
                ],
      };
    case "seen-here":
      return {
        headline,
        reason: "Scanned on this phone",
        lines: [{ text: sightingLine(result.sighting, timeZone) }, { text: `Code ends ${result.scan.code.slice(-4)}.` }],
      };
    case "queued":
      return {
        headline: "Offline",
        reason: "Let in, check later",
        lines: [{ text: `Code ends ${result.scan.code.slice(-4)}. Sheltüh checks it when this phone is back online.` }],
      };
    case "server":
      break;
  }
  const { outcome, ticket, checkedInAt, otherEventTitle } = result.result;
  switch (outcome) {
    case "admitted":
      return { headline, reason: "Checked in", lines: ticket ? ticketLines(ticket) : [] };
    case "already_checked_in":
      return {
        headline,
        reason: "Already checked in",
        lines: [
          ...(ticket ? ticketLines(ticket) : []),
          ...(checkedInAt ? [{ text: `First checked in ${formatCheckedInAt(checkedInAt, now, timeZone)}` }] : []),
          ...(result.ownAgoMs !== null ? [{ text: ownScanNote(result.ownAgoMs) }] : []),
        ],
      };
    case "not_admissible":
      return { headline, reason: "Ticket void", lines: [...(ticket ? ticketLines(ticket) : []), { text: "Its order was refunded or isn’t paid." }] };
    case "transferred":
      return {
        headline,
        reason: "Sent to someone else",
        lines: [...(ticket ? ticketLines(ticket) : []), { text: "This ticket was sent to someone else. Ask for the ticket they were sent." }],
      };
    case "other_event":
      return {
        headline,
        reason: "Wrong event",
        lines: [
          {
            text: `This ticket is for ${otherEventTitle ?? "another event"}.`,
            parts: [{ text: "This ticket is for " }, { text: otherEventTitle ?? "another event", strong: true }, { text: "." }],
          },
          ...(ticket
            ? [
                { text: `${ticket.ticketTypeName} · Ticket ${ticket.ticketNumber} of ${ticket.ticketCount} · Code ends ${ticket.codeLast4}` },
                ...(ticket.seat ? [{ text: formatSeatLine(ticket.seat), large: true }] : []),
              ]
            : []),
        ],
      };
    case "invalid":
      return { headline, reason: "Not a valid ticket", lines: [{ text: "This code isn’t a ticket for any of your events." }] };
    default:
      // An answer this build doesn't know fails closed: toneOf makes it Not verified, never Let in.
      return { headline, reason: "Don’t let in yet", lines: [{ text: UNKNOWN_OUTCOME_DETAIL }] };
  }
}

/** What VoiceOver says as a result appears (the web's §5.A8 announcement, plus the Offline door's). */
export function announcementFor(result: AppDoorResult, timeZone: string): string {
  switch (result.kind) {
    case "offline":
      return result.problem === "full"
        ? "Offline. Can’t verify. This phone’s offline list is full: don’t let in."
        : result.problem === "save-failed"
          ? "Offline. Can’t verify. The let-in couldn’t be saved: don’t let in yet."
          : "Offline. Can’t verify. Let in, check later, or don’t let in.";
    case "seen-here":
      return `Don’t let in. ${sightingLine(result.sighting, timeZone)}`;
    case "queued":
      return "Let in offline. Sheltüh checks it when this phone is back online.";
    case "unverified":
      if (result.reason === "signed-out") return SIGNED_OUT_SPOKEN;
      if (result.reason === "sign-in-expired") return SIGN_IN_EXPIRED_SPOKEN;
      return resultAnnouncement({ ...result, reason: result.reason }, timeZone);
    case "server":
      if (toneOf(result) === "hold") return "Not verified. Don’t let in yet. Update the app, then check the code again.";
      return resultAnnouncement(result, timeZone);
    default:
      return resultAnnouncement(result, timeZone);
  }
}
