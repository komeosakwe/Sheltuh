import { type ClipRoutes } from "@/components/dashboard/useEventClip";
import { adminAttachClip, adminDeleteClip, adminRequestClipUpload, attachClip, deleteClip, requestClipUpload } from "@/lib/api/clips";
import type { AdminEventRecord, EventRecord } from "@/lib/api/types";

/** The organiser's clip routes (their own draft or rejected event). */
export const ORGANISER_CLIP_ROUTES: ClipRoutes<EventRecord> = {
  request: requestClipUpload,
  attach: attachClip,
  remove: deleteClip,
};

/** The admin's clip routes (any event, any status), with the save's note for the event's log. */
export function adminClipRoutes(reason: string): ClipRoutes<AdminEventRecord> {
  const note = reason || undefined;
  return {
    request: adminRequestClipUpload,
    attach: (eventId, input, getToken) => adminAttachClip(eventId, { ...input, ...(note ? { reason: note } : {}) }, getToken),
    remove: (eventId, getToken) => adminDeleteClip(eventId, getToken, note),
  };
}
