import { type EventSectionType } from "@/lib/event-sections";
import { CARD_TITLE } from "@/components/dashboard/editor/form-styles";

/** A card's title when it's a child's legend (seating, refunds, where tickets are sold): the same as EditorCard's h3. */
export const SECTION_TITLE = CARD_TITLE;

/** Under Venue name after a Google pick that was an address, not a venue (handlePicked). */
export const VENUE_NAME_HINT = "Google found an address, not a venue name. Add the venue’s name.";
export const VENUE_NAME_HINT_ID = "venueName-hint";
export const LAST_ENTRY_HINT_ID = "lastEntry-hint";
export const LAST_ENTRY_LABEL_ID = "lastEntry-label";
/** Last entry's date input, shown for an event of 24 hours or more (lib/last-entry.ts lastEntryNeedsDate). */
export const LAST_ENTRY_DATE_ID = "lastEntry-date";
export const TICKET_NOTE_HINT_ID = "ticketNote-hint";
/** What the publishing checklist says about payouts (the Submit for review button's description). */
export const PAYOUTS_NEEDED_ID = "publish-payouts-needed";
/** The line on the ticket's counter is read out (politely) only this close to the limit, not on every keystroke. */
export const TICKET_NOTE_NEAR_LIMIT = 10;

/** A field error's element id: the control's id plus "-error" (`refundDays` → `refundDays-error`). */
export function errorId(key: string): string {
  return `${key}-error`;
}

/** The Manage page's Age select (its errors are focused there). */
export const AGE_SELECT_ID = "option-age-select";

/** A live event's Save changes, in the Manage page's top bar. */
export const LIVE_SAVE_ID = "live-save-changes";

/** The Manage page's Show more (the "Before you go" rows). */
export const MANAGE_SHOW_MORE_ID = "manage-show-more";

/** A "+ Link", "+ Lineup", "+ Playlist" or "+ New section" button. */
export function addSectionId(type: EventSectionType): string {
  return `add-section-${type}`;
}
