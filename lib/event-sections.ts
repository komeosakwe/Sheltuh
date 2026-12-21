import {
  checkLongText,
  checkShortText,
  cleanLongText,
  cleanShortText,
  isBlankShortText,
  type ShortTextCheckOptions,
  type ShortTextProblem,
} from "@/lib/before-you-go";
import { checkExternalTicketUrl, ticketProviderName, type TicketingMode } from "@/lib/ticketing";

/**
 * An event's optional sections (docs/architecture.md, "Age restriction and
 * sections"): links, a lineup, a playlist and up to three sections of the
 * organiser's own, in the order the organiser puts them, shown on the event
 * page under the description. Shared by the API (lib/server/event-input.ts
 * parseEventSections, the source of truth), the editor and the native app,
 * so it imports only other shared modules. The database holds the same shape
 * and limits (events_sections_check, private.event_sections_ok).
 *
 * Plain text everywhere (show it escaped); every URL is a checked https link
 * (lib/ticketing.ts checkExternalTicketUrl's rules) shown with its host. No
 * email addresses anywhere, no web addresses in the short texts (links go in
 * the links section). On an event whose tickets are sold on Sheltüh, a link
 * can't go to another ticketing site.
 */

export interface EventLink {
  /** 1 to EVENT_LINK_LABEL_MAX_LENGTH characters, one line. */
  label: string;
  /** An https URL as the URL parser writes it (lower-case host, punycode). */
  url: string;
}

export interface LineupEntry {
  /** 1 to LINEUP_NAME_MAX_LENGTH characters, one line. */
  name: string;
  /** Optional ("DJ set", "Headliner"): 1 to LINEUP_DETAIL_MAX_LENGTH characters; absent for none. */
  detail?: string;
}

export type EventSection =
  | { type: "links"; items: EventLink[] }
  | { type: "lineup"; items: LineupEntry[] }
  /** A Spotify, Apple Music, SoundCloud or YouTube link (PLAYLIST_HOSTS), linked out to, never embedded. */
  | { type: "playlist"; url: string }
  /** The organiser's own: a title and a body of several lines (paragraphs separated by one empty line). */
  | { type: "custom"; title: string; body: string };

export type EventSectionType = EventSection["type"];

export const EVENT_SECTION_TYPES: readonly EventSectionType[] = ["links", "lineup", "playlist", "custom"];

/** Most sections of each type. */
export const EVENT_SECTION_MAX_OF_TYPE: Readonly<Record<EventSectionType, number>> = {
  links: 1,
  lineup: 1,
  playlist: 1,
  custom: 3,
};
/** Most sections in all (one of each, three of the organiser's own). */
export const EVENT_SECTIONS_MAX = 6;
export const EVENT_LINKS_MAX = 5;
export const EVENT_LINK_LABEL_MAX_LENGTH = 40;
export const LINEUP_MAX = 30;
export const LINEUP_NAME_MAX_LENGTH = 60;
export const LINEUP_DETAIL_MAX_LENGTH = 60;
export const CUSTOM_SECTION_TITLE_MAX_LENGTH = 40;
export const CUSTOM_SECTION_BODY_MAX_LENGTH = 2000;

/** Longer raw lists than these are refused before anything in them is looked at. */
const RAW_FACTOR = 4;
/** Longer raw lists of sections than this are refused before any section is looked at. */
export const EVENT_SECTIONS_MAX_RAW = EVENT_SECTIONS_MAX * RAW_FACTOR;

/** The playlist's sites, matched on the host and any subdomain of it. The same list is in private.event_playlist_url_ok. */
export const PLAYLIST_HOSTS: readonly { label: string; domains: readonly string[] }[] = [
  { label: "Spotify", domains: ["spotify.com"] },
  { label: "Apple Music", domains: ["music.apple.com"] },
  { label: "SoundCloud", domains: ["soundcloud.com"] },
  { label: "YouTube", domains: ["youtube.com", "youtu.be"] },
];

/** The playlist site's name ("Spotify") for a link, or null when it isn't one of PLAYLIST_HOSTS. */
export function playlistProviderName(url: string): string | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  const site = PLAYLIST_HOSTS.find((s) => s.domains.some((d) => host === d || host.endsWith(`.${d}`)));
  return site ? site.label : null;
}

// The messages, positions counted from 1 as sent.
export const EVENT_SECTIONS_TOO_MANY = `Keep it to ${EVENT_SECTIONS_MAX} sections or fewer.`;
export const eventSectionsTooManyOfType = (type: EventSectionType) =>
  type === "custom"
    ? `Keep it to ${EVENT_SECTION_MAX_OF_TYPE.custom} sections of your own or fewer.`
    : `Add one ${SECTION_NAMES[type]} section at most.`;
export const EVENT_LINKS_TOO_MANY = `Keep it to ${EVENT_LINKS_MAX} links or fewer.`;
export const LINEUP_TOO_MANY = `Keep the lineup to ${LINEUP_MAX} names or fewer.`;
export const PLAYLIST_HOST_REFUSED = "Use a Spotify, Apple Music, SoundCloud or YouTube link.";
export const TICKETING_LINK_REFUSED =
  "Tickets for this event are sold on Sheltüh, so links can't go to another ticketing site.";

const SECTION_NAMES: Record<EventSectionType, string> = {
  links: "links",
  lineup: "lineup",
  playlist: "playlist",
  custom: "custom",
};

/** One part's name in a message ("Link 2's label"). */
function problemMessage(problem: Exclude<ShortTextProblem, "blank">, what: string, max: number): string {
  switch (problem) {
    case "too_long":
      return `${what} must be ${max} characters or fewer.`;
    case "ill_formed":
      return `${what} can't contain incomplete characters. Type it again.`;
    case "hidden":
      return `${what} can't contain control, invisible or text-direction characters.`;
    case "stacked_marks":
      return `${what} can't stack accents or other marks on one character.`;
    case "link":
      return `${what} can't include links or web addresses.`;
    case "email":
      return `${what} can't include email addresses.`;
  }
}

/** What a section looks like as sent: each part text (or missing); anything else is refused by the shape check. */
export type EventSectionInput =
  | { type: "links"; items: { label?: string | null; url?: string | null }[] }
  | { type: "lineup"; items: { name?: string | null; detail?: string | null }[] }
  | { type: "playlist"; url?: string | null }
  | { type: "custom"; title?: string | null; body?: string | null };

/** What validateEventSections finds: errors by field path, as the API's fieldErrors name them. */
export interface EventSectionsResult {
  /** The sections as they're stored: cleaned, blank rows and empty sections dropped, null when none is left. */
  sections: EventSection[] | null;
  /**
   * Field path → message: `sections` for the list, `sections[2]` for a
   * section, `sections[0].items[1].url` (or `.label`, `.name`, `.detail`),
   * `sections[1].url`, `sections[3].title`, `sections[3].body`. Empty when
   * the API will take them. Positions as sent, from 0.
   */
  errors: Record<string, string>;
}

/** Extra checks only the API runs, and the event's ticketing (a Sheltüh-ticketed event's links can't go to a ticketing site). */
export interface EventSectionsCheckOptions extends ShortTextCheckOptions {
  ticketingMode?: TicketingMode;
}

const text = (value: string | null | undefined) => (typeof value === "string" ? value : "");

/**
 * Cleans and checks the sections as typed, in order: at most
 * EVENT_SECTIONS_MAX sections and EVENT_SECTION_MAX_OF_TYPE of each type;
 * in each, blank rows dropped (a row with only some of its parts filled is
 * refused), then the limits, the text rules (checkShortText; a custom
 * section's body checkLongText) and the URLs (checkExternalTicketUrl, the
 * playlist's host, no ticketing site on a Sheltüh-ticketed event). A section
 * left empty is dropped, so clearing every row removes it. Never throws.
 */
export function validateEventSections(
  input: readonly EventSectionInput[],
  options: EventSectionsCheckOptions = {},
): EventSectionsResult {
  const errors: Record<string, string> = {};
  if (input.length > EVENT_SECTIONS_MAX_RAW) {
    return { sections: null, errors: { sections: EVENT_SECTIONS_TOO_MANY } };
  }
  const sections: EventSection[] = [];
  const counts: Record<EventSectionType, number> = { links: 0, lineup: 0, playlist: 0, custom: 0 };
  const sheltuh = (options.ticketingMode ?? "sheltuh") === "sheltuh";

  const short = (raw: string, max: number, path: string, what: string): string | null => {
    const problem = checkShortText(raw, max, options);
    if (problem === null) return cleanShortText(raw);
    if (problem !== "blank") errors[path] = problemMessage(problem, what, max);
    return null;
  };
  const link = (raw: string, path: string, playlist: boolean): string | null => {
    const checked = checkExternalTicketUrl(raw);
    if (!checked.ok) {
      errors[path] = checked.message;
      return null;
    }
    if (playlist && playlistProviderName(checked.url) === null) {
      errors[path] = PLAYLIST_HOST_REFUSED;
      return null;
    }
    if (!playlist && sheltuh && ticketProviderName(checked.url) !== null) {
      errors[path] = TICKETING_LINK_REFUSED;
      return null;
    }
    return checked.url;
  };

  input.forEach((section, index) => {
    const at = `sections[${index}]`;
    switch (section.type) {
      case "links": {
        const items: EventLink[] = [];
        const raw = section.items;
        if (raw.length > EVENT_LINKS_MAX * RAW_FACTOR) {
          errors[at] = EVENT_LINKS_TOO_MANY;
          return;
        }
        let filled = 0;
        raw.forEach((item, row) => {
          const label = text(item.label);
          const url = text(item.url);
          const labelBlank = isBlankShortText(label);
          const urlBlank = url.trim() === "";
          if (labelBlank && urlBlank) return;
          filled++;
          const p = `${at}.items[${row}]`;
          if (labelBlank) errors[`${p}.label`] = `Link ${row + 1} needs a label.`;
          if (urlBlank) errors[`${p}.url`] = `Link ${row + 1} needs a web address.`;
          const cleanLabel = labelBlank ? null : short(label, EVENT_LINK_LABEL_MAX_LENGTH, `${p}.label`, `Link ${row + 1}'s label`);
          const cleanUrl = urlBlank ? null : link(url, `${p}.url`, false);
          if (cleanLabel !== null && cleanUrl !== null) items.push({ label: cleanLabel, url: cleanUrl });
        });
        if (filled > EVENT_LINKS_MAX) errors[at] = EVENT_LINKS_TOO_MANY;
        counts.links++;
        if (items.length > 0) sections.push({ type: "links", items });
        return;
      }
      case "lineup": {
        const items: LineupEntry[] = [];
        const raw = section.items;
        if (raw.length > LINEUP_MAX * RAW_FACTOR) {
          errors[at] = LINEUP_TOO_MANY;
          return;
        }
        let filled = 0;
        raw.forEach((item, row) => {
          const name = text(item.name);
          const detail = text(item.detail);
          const nameBlank = isBlankShortText(name);
          const detailBlank = isBlankShortText(detail);
          if (nameBlank && detailBlank) return;
          filled++;
          const p = `${at}.items[${row}]`;
          if (nameBlank) errors[`${p}.name`] = `Lineup name ${row + 1} is missing.`;
          const cleanName = nameBlank ? null : short(name, LINEUP_NAME_MAX_LENGTH, `${p}.name`, `Lineup name ${row + 1}`);
          const cleanDetail = detailBlank ? null : short(detail, LINEUP_DETAIL_MAX_LENGTH, `${p}.detail`, `Lineup detail ${row + 1}`);
          if (cleanName !== null && (detailBlank || cleanDetail !== null)) {
            items.push(cleanDetail !== null ? { name: cleanName, detail: cleanDetail } : { name: cleanName });
          }
        });
        if (filled > LINEUP_MAX) errors[at] = LINEUP_TOO_MANY;
        counts.lineup++;
        if (items.length > 0) sections.push({ type: "lineup", items });
        return;
      }
      case "playlist": {
        counts.playlist++;
        const url = text(section.url);
        if (url.trim() === "") return;
        const clean = link(url, `${at}.url`, true);
        if (clean !== null) sections.push({ type: "playlist", url: clean });
        return;
      }
      case "custom": {
        counts.custom++;
        const title = text(section.title);
        const body = text(section.body);
        const titleBlank = isBlankShortText(title);
        const bodyProblem = checkLongText(body, CUSTOM_SECTION_BODY_MAX_LENGTH, options);
        const bodyBlank = bodyProblem === "blank";
        if (titleBlank && bodyBlank) return;
        if (titleBlank) errors[`${at}.title`] = "Give this section a title.";
        if (bodyBlank) errors[`${at}.body`] = "Write something in this section.";
        const cleanTitle = titleBlank ? null : short(title, CUSTOM_SECTION_TITLE_MAX_LENGTH, `${at}.title`, "The section's title");
        if (bodyProblem !== null && !bodyBlank) {
          errors[`${at}.body`] = problemMessage(bodyProblem, "The section's text", CUSTOM_SECTION_BODY_MAX_LENGTH);
        }
        if (cleanTitle !== null && bodyProblem === null) sections.push({ type: "custom", title: cleanTitle, body: cleanLongText(body) });
        return;
      }
    }
  });

  for (const type of EVENT_SECTION_TYPES) {
    if (counts[type] > EVENT_SECTION_MAX_OF_TYPE[type]) errors.sections ??= eventSectionsTooManyOfType(type);
  }
  if (input.length > EVENT_SECTIONS_MAX) errors.sections = EVENT_SECTIONS_TOO_MANY;
  return { sections: sections.length > 0 ? sections : null, errors };
}

/**
 * The sections as the API would store them, without the refusals: for a
 * preview of what's typed. Rows and sections that wouldn't be accepted are
 * left out.
 */
export function previewEventSections(
  input: readonly EventSectionInput[] | null | undefined,
  options: EventSectionsCheckOptions = {},
): EventSection[] | null {
  return input ? validateEventSections(input, options).sections : null;
}

/**
 * The links of sections already saved that go to a ticketing site, by the
 * path validateEventSections would name (`sections[0].items[1].url`:
 * TICKETING_LINK_REFUSED): for an event that is, or is being made,
 * Sheltüh-ticketed without sending its sections (switched from external
 * ticketing, or published), which would otherwise keep them. Playlists are
 * never ticketing links. Empty when there's none.
 */
export function storedTicketingLinkErrors(sections: readonly EventSection[] | null | undefined): Record<string, string> {
  const errors: Record<string, string> = {};
  (sections ?? []).forEach((section, index) => {
    if (section.type !== "links") return;
    section.items.forEach((item, row) => {
      if (ticketProviderName(item.url) !== null) errors[`sections[${index}].items[${row}].url`] = TICKETING_LINK_REFUSED;
    });
  });
  return errors;
}
