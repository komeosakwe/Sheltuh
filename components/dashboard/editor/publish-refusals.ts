import { LOCATION_REQUIRED_TEXT } from "@/components/dashboard/editor/draft";
import type { PublishRefusalCode } from "./editor-types";

/** Said by the buttons when the organiser has no profile picture (the API's refusal, lib/server/logo-refusal.ts), and why. */
export const LOGO_REQUIRED_TEXT = "Add a profile picture before you publish or submit. It\u2019s shown on your profile and event pages.";
/** Said by the buttons (never sent) when publishing or submitting is pressed while the picture it needs is uploading. */
export const PICTURE_UPLOADING_TEXT = "Your picture is still uploading. Try again once it\u2019s saved.";
/** The picture field's error when the bar's Submit for review is pressed without one (as the join flow's Continue). */
export const PICTURE_SUBMIT_ERROR = "Add a profile picture before you submit.";

/** What each refusal says by the buttons; `reload`: it offers to reload the page. */
export const PUBLISH_REFUSALS: Record<PublishRefusalCode, { text: string; reload: boolean }> = {
  event_ended: {
    text: "This event has already ended, so it can\u2019t be published.",
    reload: false,
  },
  in_review: {
    text: "This event is already waiting for review (it was sent from another tab or device). Reload the page to see it.",
    reload: true,
  },
  event_changed: {
    text: "This event\u2019s ticket link changed while it was being published. Your changes were saved: reload the page, then publish again.",
    reload: true,
  },
  location_required: { text: LOCATION_REQUIRED_TEXT, reload: false },
  // The API's own words (lib/server/logo-refusal.ts), with the picture field under it to add one (publishControls).
  logo_required: { text: LOGO_REQUIRED_TEXT, reload: false },
  picture_uploading: { text: PICTURE_UPLOADING_TEXT, reload: false },
  picture_just_saved: {
    text: "Your picture finished saving just after this was sent, so nothing was published. Try again now.",
    reload: false,
  },
};
