/** The label of the tracking link an event's QR code carries (docs/architecture.md, "Event QR codes"). */
export const QR_TRACKING_LABEL = "QR code";

/** Whether a tracking link is the one the event's QR code counts its visits under. */
export function isQrLink(link: { label: string }): boolean {
  return link.label.trim().toLowerCase() === QR_TRACKING_LABEL.toLowerCase();
}
