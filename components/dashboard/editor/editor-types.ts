import { type GetToken } from "@/lib/api/client";
import type { AdminEventRecord, EventRecord, LogoRequiredCode, PublishEventConflictCode } from "@/lib/api/types";

export interface OrganiserProps {
  getToken: GetToken;
  mode?: "organiser";
  initial?: EventRecord;
  onSaved: (record: EventRecord) => void;
  /**
   * The organiser's `payoutsEnabled` (GET /api/organisers/me); undefined while
   * it isn't known. False: an event with paid Sheltüh tickets says, by its
   * tickets and where it's published, that payouts come first, and Publish…
   * isn't offered (it's refused with 409 `payouts_required`). Saving a draft
   * never needs them.
   */
  payoutsEnabled?: boolean;
  /**
   * Reads the organiser again (they may have set payouts up in another tab): `payoutsEnabled` follows, and it resolves
   * with whether they're on. Rejects when it couldn't be read. Called while payouts are what's stopping a publish, when
   * the Publish panel opens and when the tab is shown again.
   */
  onCheckPayouts?: () => Promise<boolean>;
  /** False: the organiser has no logo yet, so "Before you publish" suggests adding one (advisory). Unset: not shown. */
  organiserHasLogo?: boolean;
  /**
   * The organiser's `eventReviewRequired` (an admin checks their events before
   * they go live): Publish… says it will be sent for review, and why.
   */
  eventReviewRequired?: boolean;
  /** The organiser's name, for the preview of a new event (a saved event's own is used otherwise). */
  organiserName?: string;
  /**
   * How a saved event is laid out: `steps` (the default) is the three-step editor a new event is
   * made in; `manage` is the Manage event page (/dashboard/[eventId], Latte's FINAL frame
   * 807:11475), the same form arranged as a title block, rows that open their editors in a panel,
   * and the settings beside them. A new event (no `initial`) always has the steps.
   */
  layout?: "steps" | "manage";
  onReload?: never;
  reauthForm?: never;
  onReauthNeeded?: never;
}

/**
 * Admin authoring (/admin/events/new and /admin/events/[eventId]/edit): any
 * status is editable, a new event picks its organiser (or creates a
 * platform-managed one), ticketing is editable, saving can publish, and an
 * edit carries the version it started from (a conflict is reported, with
 * `onReload` to fetch the latest version). Every admin route answers with an
 * AdminEventRecord, and that's what `onSaved` gets.
 */
export interface AdminProps {
  getToken: GetToken;
  mode: "admin";
  initial?: AdminEventRecord;
  onSaved: (record: AdminEventRecord) => void;
  payoutsEnabled?: never;
  onCheckPayouts?: never;
  organiserHasLogo?: never;
  eventReviewRequired?: never;
  organiserName?: never;
  layout?: never;
  /** Fetch the latest version after a save conflict (remount the editor with it). */
  onReload?: () => void;
  /**
   * The admin edit page has one sign-in form for the editor and its Trending
   * panel (InlineReauth's fields have fixed ids). `onReauthNeeded(true)`: a
   * save found the session expired; `(false)`: it no longer needs the form.
   * `reauthForm`: this editor shows the form (default true); otherwise the
   * message points to the Trending panel's, below it.
   */
  reauthForm?: boolean;
  onReauthNeeded?: (needed: boolean) => void;
}

export type Props = OrganiserProps | AdminProps;

/** The publish response: the event, and (from the API, when it says) why it was sent to review (apiReviewReason). */
export type PublishedEvent = EventRecord & { reviewReason?: string };

/**
 * A publish refused with a 409 other than payouts (those have their own message and link), or with the 400 for an
 * organiser without a profile picture (`logo_required`).
 */
export type PublishRefusalCode = Exclude<PublishEventConflictCode, "payouts_required"> | LogoRequiredCode | PictureRefusalCode;

/**
 * The editor's own refusals about the picture field, never sent: `picture_uploading` (Publish now, Send for review or
 * Submit for review pressed while the picture it needs is still on its way up), `picture_just_saved` (the API refused
 * for want of one, but the picture finished saving after the publish was sent).
 */
export type PictureRefusalCode = "picture_uploading" | "picture_just_saved";

/** The Manage event page's editors, each opened from its row (EditorPanel); the panel's element id is `panel-{name}`. */
export type ManagePanel =
  | "cover"
  | "when"
  | "venue"
  | "tickets"
  | "refunds"
  | "publish"
  | "live-tickets"
  | "live-details"
  | "message"
  | "settings"
  | "promo-codes"
  // A section's own panel (SectionsEditor.tsx sectionPanelName).
  | `section-${string}`;
