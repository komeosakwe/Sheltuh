import { VENUE_LOCATION_ID } from "@/components/dashboard/VenueLocationField";
import { VENUE_SUBURB_ID } from "@/components/dashboard/VenueSuburbField";
import { type ChecklistRow } from "@/components/dashboard/editor/PublishChecklist";
import { LOGO_PICKER_ID } from "@/components/dashboard/OrganiserLogoField";
import { LOCATION_REQUIRED_TEXT } from "@/components/dashboard/editor/draft";
import { PAYOUTS_NEEDED_ID } from "@/components/dashboard/editor/editor-ids";

/** The Publish panel's "Still to do": a row for each thing publishing still needs, with where to fix it. */
export function publishChecklist({
  problems,
  venueLocation,
  dateProblem,
  start,
  end,
  ticketProblem,
  controlForKey,
  external,
  payoutsNeeded,
  payoutsError,
  showPicture,
  logoNeeded,
}: {
  /** The form as it stands, checked the way a save checks it (draftErrors). */
  problems: Record<string, string>;
  venueLocation: { hasPin: boolean };
  dateProblem: string | null;
  start: { date: string };
  end: { date: string };
  ticketProblem: string | undefined;
  controlForKey: (key: string) => string | null;
  external: boolean;
  payoutsNeeded: boolean;
  payoutsError: string | null;
  showPicture: boolean;
  logoNeeded: boolean;
}): ChecklistRow[] {
  // What publishing still needs, and nothing else: no row for what's done, or optional.
  const need = (key: string, name: string, ok: boolean, word: string, goTo: { label: string; id: string }): ChecklistRow[] =>
    ok ? [] : [{ key, name, word, goTo }];
  const checklist: ChecklistRow[] = [
    ...need("title", "Title", !problems.title, "Add a title", { label: "Title", id: "title" }),
    ...need("description", "Description", !problems.description, "Add a description", { label: "Description", id: "description" }),
    ...need("venue", "Venue", !problems.venueName && !problems.venueAddress && !problems.suburb, "Add the venue", {
      label: "Venue",
      id: problems.venueName ? "venueName" : problems.venueAddress ? "venueAddress" : VENUE_SUBURB_ID,
    }),
    ...need("pin", "Venue pin", venueLocation.hasPin, LOCATION_REQUIRED_TEXT, { label: "Venue", id: VENUE_LOCATION_ID }),
    ...need("when", "Date and time", !problems.start && !problems.end && !dateProblem, dateProblem ?? "Add the start and end", {
      label: "Date and time",
      id: problems.start ? (start.date ? "start-time" : "start-date") : end.date ? "end-time" : "end-date",
    }),
    ...need("tickets", "Tickets", !ticketProblem, (ticketProblem && problems[ticketProblem]) || "Fix the ticket types", {
      label: "Tickets",
      id: ticketProblem ? (controlForKey(ticketProblem) ?? "add-ticket-type") : "add-ticket-type",
    }),
    ...(external
      ? []
      : need("refund", "Refund policy", !problems.refundDays, "Enter the refund days", { label: "Tickets", id: "refundDays" })),
    // Asked for once: the server's refusal, when it's shown, has the link.
    ...(payoutsNeeded && !payoutsError
      ? [
          {
            key: "payouts",
            name: "Payouts",
            word: "Needed to sell paid tickets. Save your changes first.",
            wordId: PAYOUTS_NEEDED_ID,
            payoutsLink: true,
          },
        ]
      : []),
    // The picture field is in this panel (with Publish…): Go to focuses its picker.
    ...need("logo", "Profile picture", !(showPicture && logoNeeded), "Add one before publishing", {
      label: "profile picture",
      id: LOGO_PICKER_ID,
    }),
  ];
  return checklist;
}
