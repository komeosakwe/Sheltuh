import { seatMapHref, seatMapLinkLabel } from "@/components/dashboard/SeatingChoice";
import { type DashMenuItem } from "@/components/dashboard/ui/DashMenu";
import type { EventRecord } from "@/lib/api/types";
import { eventQrHref } from "@/lib/organiser-nav";
import type { ManagePanel } from "@/components/dashboard/editor/editor-types";

/**
 * The Manage event page's More ⋯ menu: preview, copy link, tracking links, duplicate, the attendee list, then what the
 * page offered before the frames (the poster code, the seat map, messaging holders) and Save changes (the frames' only
 * primary is Submit, which saves first).
 */
export function manageMoreItems({
  setPreviewOpen,
  publicPath,
  copyEventLink,
  current,
  eventPath,
  duplicateEvent,
  buyersOpen,
  downloadAttendees,
  external,
  published,
  setPanel,
  locked,
  saving,
  onSave,
}: {
  setPreviewOpen: (open: boolean) => void;
  /** The live event's public page (null: it has none yet). */
  publicPath: string | null;
  copyEventLink: (path: string) => void;
  current: EventRecord | undefined;
  eventPath: string;
  duplicateEvent: () => Promise<void>;
  buyersOpen: boolean;
  downloadAttendees: () => Promise<void>;
  external: boolean;
  published: boolean;
  setPanel: (panel: ManagePanel) => void;
  locked: boolean;
  saving: boolean;
  /** Save changes: submits the event's form. */
  onSave: () => void;
}): DashMenuItem[] {
  const moreItems: DashMenuItem[] = [
    {
      key: "preview",
      label: "Preview event page",
      onSelect: () => setPreviewOpen(true),
    },
    {
      key: "copy-link",
      label: "Copy event link",
      disabled: !publicPath,
      onSelect: () => publicPath && copyEventLink(publicPath),
    },
    // A link per place the event is shared, at the end of its Insights page. A draft's too: links can be made before launch.
    ...(current
      ? [
          {
            key: "tracking-links",
            label: "Tracking links",
            href: `/dashboard/events/${eventPath}/analytics#links`,
          },
        ]
      : []),
    {
      key: "duplicate",
      label: "Duplicate event",
      onSelect: () => void duplicateEvent(),
    },
    {
      key: "attendees",
      label: "Download attendee list",
      aside: "CSV",
      disabled: !buyersOpen,
      onSelect: () => void downloadAttendees(),
    },
    // Beyond the frame's rows: what the page offered before, kept (the poster code, the seat map, messaging holders).
    ...(publicPath && current
      ? [
          {
            key: "qr-code",
            label: "QR code",
            href: eventQrHref(current.eventId),
            dividerBefore: true,
          },
        ]
      : []),
    ...(!external && current
      ? [
          {
            key: "seat-map",
            label: seatMapLinkLabel(current.seating),
            href: seatMapHref(current.eventId, false),
            dividerBefore: !publicPath,
          },
        ]
      : []),
    ...(published && current
      ? [
          {
            key: "message",
            label: "Message ticket holders",
            onSelect: () => setPanel("message"),
          },
        ]
      : []),
    // Saving without sending it for review: the frames' only primary is Submit (which saves first), so it lives here.
    ...(!locked
      ? [
          {
            key: "save",
            label: saving ? "Saving…" : "Save changes",
            dividerBefore: true,
            onSelect: onSave,
          },
        ]
      : []),
  ];
  return moreItems;
}
