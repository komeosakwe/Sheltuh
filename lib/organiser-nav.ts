import type { OrganiserStatus } from "@/lib/api/types";

/**
 * The organiser area's places (Latte's FINAL "Org / Sidebar · 1201" 807:16303 and the 390 frames' tab row), in the
 * frames' order, listing only the pages that are built. The frames draw Overview, Events, Analytics, Attendees,
 * Payouts and Settings. Attendees is the organiser-wide counts page (/dashboard/attendees; each event's buyers are
 * still on its own Orders page); "Settings" is the organiser's settings page that exists today, their public profile
 * (/dashboard/profile). Each later page swaps its entry in here.
 */
export type OrganiserNavKey = "overview" | "events" | "analytics" | "attendees" | "payouts" | "profile";

export interface OrganiserNavLink {
  key: OrganiserNavKey;
  label: string;
  href: string;
}

/** The Overview, the dashboard's home. */
export const OVERVIEW_HREF = "/dashboard";
/** The events list (Latte's Events tab). */
export const EVENTS_HREF = "/dashboard/events";
/** A new event (the editor). */
export const NEW_EVENT_HREF = "/dashboard/new";

/** Where an organiser manages one of their events: its editor (read-only once live, with its panels). */
export function manageEventHref(eventId: string): string {
  return `/dashboard/${encodeURIComponent(eventId)}`;
}

/** An event's QR code (docs/architecture.md, "Event QR codes"). */
export function eventQrHref(eventId: string): string {
  return `/dashboard/events/${encodeURIComponent(eventId)}/qr`;
}

/** An event's printable QR sign. */
export function eventQrSignHref(eventId: string): string {
  return `${eventQrHref(eventId)}/sign`;
}

export const ORGANISER_NAV: OrganiserNavLink[] = [
  { key: "overview", label: "Overview", href: OVERVIEW_HREF },
  { key: "events", label: "Events", href: EVENTS_HREF },
  { key: "analytics", label: "Analytics", href: "/dashboard/analytics" },
  { key: "attendees", label: "Attendees", href: "/dashboard/attendees" },
  { key: "payouts", label: "Payouts", href: "/dashboard/payouts" },
  { key: "profile", label: "Settings", href: "/dashboard/profile" },
];

/** An event's report belongs to Analytics (its back link is "← Analytics"). */
const EVENT_ANALYTICS_PATH = /^\/dashboard\/events\/[^/]+\/analytics\/?$/;
/** The host's plan is reached from Settings. */
const PLAN_PATH = /^\/dashboard\/pro\/?$/;

/**
 * Organiser pages that are their own full-screen surface, with their own way back, so no frame
 * or nav: the door scanner (docs/design/check-in.md), the seat-map editor (a grid the height of
 * the screen, docs/design/seating.md §5.13), and a new event's steps (the FINAL New event frames,
 * 807:11955 to 807:12351: one panel on the page with "← Your events", no side menu).
 */
const FULL_SCREEN_PATH = /^\/dashboard\/[^/]+\/(check-in|seat-map)\/?$/;
const NEW_EVENT_PATH = /^\/dashboard\/new\/?$/;

export function isFullScreenOrganiserPath(pathname: string): boolean {
  return FULL_SCREEN_PATH.test(pathname) || NEW_EVENT_PATH.test(pathname);
}

const NO_PICTURE_NEEDED_PATH = /^\/dashboard\/([^/]+\/check-in|profile)\/?$/;

/**
 * Whether a dashboard page waits for the organiser's profile picture (PictureRequired): all of them but the door
 * scanner, which never keeps guests waiting, and the Profile page, whose own field adds it.
 */
export function pathNeedsPicture(pathname: string): boolean {
  return !NO_PICTURE_NEEDED_PATH.test(pathname);
}

/**
 * The place a dashboard page belongs to: the Overview for /dashboard itself; Payouts, Analytics and
 * Profile for their own pages (an event's report is in Analytics, the host's plan in Settings); and Events for the list and
 * everything about one event (new, edit, orders). Null outside the dashboard.
 */
export function organiserSectionFor(pathname: string): OrganiserNavKey | null {
  if (pathname !== OVERVIEW_HREF && !pathname.startsWith(`${OVERVIEW_HREF}/`)) return null;
  if (pathname === OVERVIEW_HREF || pathname === `${OVERVIEW_HREF}/`) return "overview";
  if (EVENT_ANALYTICS_PATH.test(pathname)) return "analytics";
  if (PLAN_PATH.test(pathname)) return "profile";
  const match = ORGANISER_NAV.find(
    (link) => link.href !== OVERVIEW_HREF && (pathname === link.href || pathname.startsWith(`${link.href}/`)),
  );
  return match?.key ?? "events";
}

/**
 * Whether `link` is where you are: "page" on its own page, "true" on a page inside it (an event's
 * editor is in Events), false otherwise.
 */
export function organiserCurrent(link: OrganiserNavLink, pathname: string): "page" | "true" | false {
  if (organiserSectionFor(pathname) !== link.key) return false;
  const own = pathname === link.href || pathname === `${link.href}/`;
  return own ? "page" : "true";
}

/** The For organisers page: what organising on Sheltüh is, open to anyone signed in or out. */
export const ORGANISERS_HREF = "/organisers";
/** The organiser application (its "Create your event" button, and every link that means "apply"). */
export const ORGANISERS_APPLY_HREF = "/organisers/apply";

/**
 * aria-current for a For organisers link that goes to the For organisers page: "page" there, "true" on the
 * application (part of the same place). Never on an organiser's public profile (/organisers/{id}), which isn't.
 */
export function organisersPageCurrent(pathname: string): "page" | "true" | undefined {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  if (path === ORGANISERS_HREF) return "page";
  if (path === ORGANISERS_APPLY_HREF) return "true";
  return undefined;
}

/** What's known of the signed-in account's organiser record (useOrganiser's result). */
export interface OrganiserLoad {
  loading: boolean;
  organiser: { status: OrganiserStatus } | null;
  error: string | null;
}

/**
 * Whether the signed-in account is an approved organiser, as far as the page can tell yet: by its
 * organiser record once that has loaded; while it loads, by the hint that this browser last showed
 * them the organiser frame (lib/organiser-frame-hint.ts, `hinted`). The hint only stands in until
 * the record arrives, and a record that failed to load counts as not known. Never for anyone signed
 * out, or in the demo (accounts not configured).
 */
export function isKnownOrganiser({
  signedIn,
  record,
  hinted,
}: {
  /** Accounts are configured here and someone is signed in. */
  signedIn: boolean;
  record: OrganiserLoad;
  hinted: boolean;
}): boolean {
  if (!signedIn) return false;
  if (record.loading) return hinted;
  return record.error === null && record.organiser?.status === "approved";
}

/**
 * Where a "For organisers" link in the site's own navigation goes (the header, the phone drawer,
 * the footer): an approved organiser straight to their dashboard (the owner, 26 Oct 2026: "if
 * someone is already an organiser clicking for organiser should take them to the dashboard"),
 * everyone else to the For organisers page.
 */
export function organisersHref(knownOrganiser: boolean): string {
  return knownOrganiser ? OVERVIEW_HREF : ORGANISERS_HREF;
}
