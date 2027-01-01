import type { EventPhoto } from "~/shared";
import type { IconName } from "~/ui/Icon";
import { DELETE_PHOTO, HIDE_PHOTO, REPORT_PHOTO, UNHIDE_PHOTO } from "./album-words";

export type PhotoActionId = "report" | "hide" | "unhide" | "delete";

export interface PhotoAction {
  id: PhotoActionId;
  label: string;
  icon: IconName;
  /** Drawn in `danger` (Delete). */
  danger?: boolean;
}

/**
 * A photo's options, in order (docs/design/event-chat.md §5.11 "Photo options"), the same rows as its screen-reader
 * actions (§7): your own, Delete; someone else's, Report, and for the host Hide (or Unhide on one that's hidden) first.
 * The host's own photos are theirs to delete.
 */
export function photoActions(photo: EventPhoto, viewerIsHost: boolean): PhotoAction[] {
  if (photo.fromYou) return [{ id: "delete", label: DELETE_PHOTO, icon: "trash", danger: true }];
  const report: PhotoAction = { id: "report", label: REPORT_PHOTO, icon: "flag" };
  if (!viewerIsHost) return [report];
  return [photo.hidden ? { id: "unhide", label: UNHIDE_PHOTO, icon: "eye" } : { id: "hide", label: HIDE_PHOTO, icon: "hide" }, report];
}
